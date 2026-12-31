/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

const push = vi.hoisted(() => ({ send: vi.fn(async (..._: any[]) => ({})) }));
vi.mock("web-push", () => ({
  default: { setVapidDetails: vi.fn(), sendNotification: push.send },
}));
vi.mock("../../server/config", async (orig) => {
  const mod: any = await orig();
  return { ...mod, config: { ...mod.config, VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv" } };
});
vi.mock("../../server/agent/tools/handlers/weatherHandler", () => ({
  weatherHandler: vi.fn(async () => ({
    success: true,
    data: { avgLowTemp: 20, avgHighTemp: 30, conditionsSummary: "Rain" },
  })),
}));

// Atlas writes recaps and packing lists; these stand in for it.
vi.mock("../../server/agent/agentLoop", async (orig) => ({
  ...(await orig<object>()),
  runAgentLoop: vi.fn(async () => ({ message: '{"title":"Our secret night","summary":"S"}' })),
}));

import request from "supertest";
import { MasterOrchestrator } from "../../server/agent/multiAgent/MasterOrchestrator";
import { NOTIFICATION_TYPES } from "@shared/constants";
import {
  JournalEntryModel,
  NotificationModel,
  PackingListModel,
  PushSubscriptionModel,
  TripModel,
  UserModel,
} from "@shared/schema";
import { app } from "../../server/index";
import { runReminderSweep } from "../../server/scheduler";
import { deliver, sendHeldPushes } from "../../server/push";
import {
  isDaytime,
  localClock,
  todayFor,
  tripNow,
  tripZone,
  zoneFor,
} from "../../server/services/tripClock";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { createUser, createTrip } from "../helpers/factories";

type Person = { id: string; auth: Record<string, string> };
const DAY = 86_400_000;
// Noon in India.
const NOON = new Date("2027-03-10T06:30:00Z");
const NIGHT = new Date("2027-03-10T18:30:00Z");
const from = (days: number) => new Date(Date.parse("2027-03-10T00:00:00Z") + days * DAY);
const PRIVATE = /pack|budget|spen[dt]|expense|journal|₹|INR/i;

describe("trip notifications", () => {
  let owner: Person, editor: Person, ravi: Person, meera: Person;
  let trip: string;
  let token: string;

  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());

  const signUp = async (email: string): Promise<Person> => {
    const r = await request(app).post("/api/v1/auth/signup").send(createUser({ email }));
    return { id: r.body.user.id, auth: { Authorization: `Bearer ${r.body.token}` } };
  };
  const join = async (displayName: string): Promise<Person> => {
    const r = await request(app)
      .post(`/api/v1/trips/invite/${token}/join`)
      .send({ displayName, over18: true, agreed: true });
    const Cookie = ([] as string[]).concat(r.headers["set-cookie"] as any).join("; ");
    return { id: r.body.user.id, auth: { Cookie } };
  };
  const notes = (who: Person, type?: string) =>
    NotificationModel.find({ userId: who.id, ...(type ? { type } : {}) })
      .sort({ createdAt: 1 })
      .lean();
  const starts = (days: number, more = {}) =>
    TripModel.updateOne(
      { _id: trip },
      { $set: { startDate: from(days), days: 6, remindersSent: [], ...more } },
    );
  const zone = (name: string) =>
    TripModel.updateOne({ _id: trip }, { $set: { timeZone: { place: "Goa", name } } });
  const vote = (who: Person, activityId: string, v: number) =>
    request(app)
      .post(`/api/v1/trips/${trip}/itinerary/vote`)
      .set(who.auth)
      .send({ dayIndex: 0, activityId, vote: v });
  const device = (who: Person) =>
    PushSubscriptionModel.create({
      userId: who.id,
      endpoint: `https://fcm.googleapis.com/fcm/send/${who.id}`,
      keys: { p256dh: "k", auth: "a" },
    });
  const settled = () => new Promise((r) => setTimeout(r, 150));

  beforeEach(async () => {
    await clearDB();
    owner = await signUp("asha@realmail.in");
    editor = await signUp("dev@realmail.in");
    const activities = ["a1", "a2"].map((id) => ({ id, title: `Stop ${id}` }));
    trip = (
      await request(app)
        .post("/api/v1/trips")
        .set(owner.auth)
        .send({
          ...createTrip(owner.id),
          destination: "Goa",
          itinerary: [{ day: 1, dayIndex: 0, activities }],
        })
    ).body.id;
    await TripModel.updateOne(
      { _id: trip },
      {
        $set: { budget: 1000, currency: "INR" },
        $push: { collaborators: { userId: editor.id, role: "editor" } },
      },
    );
    await zone("Asia/Kolkata");
    token = (await request(app).post(`/api/v1/trips/${trip}/invite`).set(owner.auth).send({})).body
      .inviteToken;
    ravi = await join("Ravi");
    meera = await join("Meera");
    await settled();
    await NotificationModel.deleteMany({});
    push.send.mockClear();
  });

  it("reminds friends and guests too, without money, journal or packing", async () => {
    await PackingListModel.create({
      userId: owner.id,
      tripId: trip,
      name: "List",
      items: [{ id: "1", name: "Hat", packed: true }] as any,
    });
    for (const days of [7, 3, 1, 0, -1, -5, -6]) {
      await starts(days);
      await runReminderSweep(NOON);
    }
    const mine = await notes(owner, "trip-reminder");
    const theirs = await notes(ravi, "trip-reminder");
    expect(mine.some((n) => /packing/.test(n.message))).toBe(true);
    expect(theirs.map((n) => n.title)).toEqual([
      "One week to go",
      "3 days until your trip",
      "Your trip is tomorrow",
      "Your trip starts today",
      "Day 2 in Goa",
      "Last day in Goa",
      "Welcome back!",
    ]);
    for (const n of theirs) {
      expect(`${n.title} ${n.message}`).not.toMatch(PRIVATE);
      expect(n.link).toBe(`/app/trips/${trip}?tab=itinerary`);
    }
  });

  it("keeps the budget and journal nudges to people who can open them", async () => {
    await starts(-1, {
      expenses: [{ id: "e", amount: 900, currency: "INR", category: "food", date: NOON }],
    });
    expect(await JournalEntryModel.countDocuments({})).toBe(0);
    await runReminderSweep(NOON);
    const titles = async (p: Person) => (await notes(p, "trip-reminder")).map((n) => n.title);
    for (const p of [owner, editor]) {
      expect(await titles(p)).toHaveLength(3);
      expect(await titles(p)).toContain("A quick budget check-in");
    }
    expect(await titles(ravi)).toEqual(["Day 2 in Goa"]);
    // A nickname guest stays a friend even if someone makes them an editor.
    await starts(-1);
    await TripModel.updateOne(
      { _id: trip, "collaborators.userId": meera.id },
      { $set: { "collaborators.$.role": "editor" } },
    );
    await runReminderSweep(NOON);
    expect(await titles(meera)).toEqual(["Day 2 in Goa", "Day 2 in Goa"]);
  });

  it("sends nothing to people who left or are out", async () => {
    await request(app).delete(`/api/v1/trips/${trip}/collaborators/me`).set(ravi.auth);
    await request(app)
      .put(`/api/v1/trips/${trip}/collaborators/me/out`)
      .set(meera.auth)
      .send({ out: true });
    await NotificationModel.deleteMany({});
    await starts(3);
    await runReminderSweep(NOON);
    await vote(editor, "a1", 1);
    await settled();
    expect(await notes(owner)).toHaveLength(2);
    expect(await notes(ravi)).toEqual([]);
    expect(await notes(meera)).toEqual([]);
  });

  it("waits for 8am at the destination and uses its date", async () => {
    expect(isDaytime("Asia/Kolkata", new Date("2027-03-10T02:29:00Z"))).toBe(false);
    expect(isDaytime("Asia/Kolkata", new Date("2027-03-10T02:30:00Z"))).toBe(true);
    expect(isDaytime("Asia/Kolkata", new Date("2027-03-10T14:29:00Z"))).toBe(true);
    expect(isDaytime("Asia/Kolkata", new Date("2027-03-10T14:30:00Z"))).toBe(false);
    // Still the 9th in New York when it's the 10th in India.
    expect(localClock("America/New_York", new Date("2027-03-10T02:00:00Z"))).toEqual({
      day: Date.UTC(2027, 2, 9),
      hour: 21,
    });

    await zone("America/New_York");
    await starts(1);
    await runReminderSweep(NOON); // 1:30am there
    expect(await notes(owner)).toEqual([]);
    await runReminderSweep(new Date("2027-03-10T15:00:00Z")); // 10am there
    expect((await notes(owner)).map((n) => n.title)).toEqual(["Your trip is tomorrow"]);
  });

  it("goes by each person's own clock before the trip, and the destination's from day 1", async () => {
    const lives = (who: Person, timeZone: string) =>
      UserModel.updateOne({ _id: who.id }, { $set: { timeZone } });
    const titles = async (p: Person) => (await notes(p, "trip-reminder")).map((n) => n.title);
    await zone("America/New_York");
    await lives(owner, "Asia/Kolkata");
    await lives(editor, "America/New_York");
    await starts(1);

    await runReminderSweep(NOON); // 12:00 in India, 1:30am in New York
    expect(await titles(owner)).toEqual(["Your trip is tomorrow"]);
    expect(await titles(editor)).toEqual([]);
    const late = new Date("2027-03-10T15:00:00Z"); // 8:30pm in India, 10am in New York
    await runReminderSweep(late);
    await runReminderSweep(late);
    expect(await titles(owner)).toHaveLength(1);
    expect(await titles(editor)).toEqual(["Your trip is tomorrow"]);

    // The start day has come in India, but not yet where they're going.
    await runReminderSweep(new Date("2027-03-11T04:00:00Z"));
    expect(await titles(owner)).toHaveLength(1);
    await runReminderSweep(new Date("2027-03-11T15:00:00Z"));
    for (const p of [owner, editor])
      expect((await titles(p)).at(-1)).toBe("Your trip starts today");
  });

  it("doesn't repeat a reminder everyone had before this", async () => {
    await starts(3, { remindersSent: ["T-3"] });
    await runReminderSweep(NOON);
    expect(await notes(owner, "trip-reminder")).toEqual([]);
  });

  it("picks the clock by the trip's dates, and theirs again afterwards", async () => {
    await UserModel.updateOne({ _id: owner.id }, { $set: { timeZone: "Asia/Kolkata" } });
    const clock = async (days: number) => {
      const startDate = from(days);
      const t = { _id: trip, destination: "Goa", timeZone: { place: "Goa", name: "Asia/Tokyo" } };
      return zoneFor({ ...t, startDate, days: 3 }, owner.id, NOON);
    };
    expect(await clock(1)).toBe("Asia/Kolkata");
    expect(await clock(0)).toBe("Asia/Tokyo");
    expect(await clock(-2)).toBe("Asia/Tokyo");
    expect(await clock(-3)).toBe("Asia/Kolkata");
  });

  it("keeps the time zone a device reports, ignores nonsense, and shows it to nobody", async () => {
    const zoneOf = async (who: Person) =>
      (await UserModel.findById(who.id).select("+timeZone").lean())?.timeZone;
    const open = (who: Person, tz: string) =>
      request(app).get("/api/v1/auth/profile").set(who.auth).set("X-Time-Zone", tz);
    expect((await open(ravi, "Europe/Paris")).status).toBe(200);
    expect(await zoneOf(ravi)).toBe("Europe/Paris");
    expect((await open(ravi, "Mars/Olympus")).status).toBe(200);
    expect(await zoneOf(ravi)).toBe("Europe/Paris");
    for (const url of [`/api/v1/trips/${trip}`, `/api/v1/trips/${trip}/collaborators`]) {
      expect((await request(app).get(url).set(owner.auth)).text).not.toContain("Europe/Paris");
    }
  });

  it("looks the time zone up once, by a stop's location, and again for a new destination", async () => {
    const lookUp = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => Response.json({ timezone: "Asia/Tokyo" }));
    try {
      await TripModel.updateOne({ _id: trip }, { $unset: { timeZone: 1 } });
      const get = () => TripModel.findById(trip).select("+timeZone").lean() as any;
      const t = { ...(await get()), itinerary: [{ activities: [{ lat: 35.6, lon: 139.7 }] }] };
      expect(await tripZone(t)).toBe("Asia/Tokyo");
      expect(String(lookUp.mock.calls[0][0])).toContain("latitude=35.6&longitude=139.7");
      expect(await tripZone(await get())).toBe("Asia/Tokyo");
      expect(lookUp).toHaveBeenCalledTimes(1);
      await tripZone({ ...(await get()), destination: "Kyoto" });
      expect(lookUp).toHaveBeenCalledTimes(2);
      lookUp.mockRejectedValue(new Error("down"));
      expect(await tripZone({ ...(await get()), destination: "Osaka" })).toBe("Asia/Kolkata");
      const seen = await request(app).get(`/api/v1/trips/${trip}`).set(owner.auth);
      expect(seen.body.timeZone).toBeUndefined();
    } finally {
      lookUp.mockRestore();
    }
  });

  describe("on a trip through several cities", () => {
    const places = [
      { id: "t", name: "Tokyo", days: 2 },
      { id: "n", name: "New York", days: 2 },
      { id: "l", name: "London", days: 1 },
    ];
    const timeZones = [
      { place: "Tokyo", name: "Asia/Tokyo" },
      { place: "New York", name: "America/New_York" },
      { place: "London", name: "Europe/London" },
    ];
    const tour = { destination: "Tokyo", days: 5, places, timeZones };

    it("goes by the clock of the day's city", async () => {
      const at = (days: number) =>
        tripNow({ _id: trip, ...tour, startDate: from(days) }, new Date("2027-03-10T15:00:00Z"));
      // Midnight in Tokyo, so it's the 11th there.
      expect(await at(1)).toEqual({ zone: "Asia/Tokyo", dayIndex: 0 });
      expect(await at(-1)).toEqual({ zone: "America/New_York", dayIndex: 1 });
      // The 11th in Tokyo, but still the last day in New York.
      expect(await at(-3)).toEqual({ zone: "America/New_York", dayIndex: 3 });
      expect(await at(-4)).toEqual({ zone: "Europe/London", dayIndex: 4 });
    });

    it("leaves each city by that city's own clock", async () => {
      // Two days in Tokyo, one in Los Angeles, two in Tokyo, starting on 1 March.
      const there = {
        _id: trip,
        destination: "Tokyo",
        days: 5,
        startDate: new Date("2027-03-01"),
        places: [
          { id: "t", name: "Tokyo", days: 2 },
          { id: "a", name: "Los Angeles", days: 1 },
          { id: "b", name: "Tokyo", days: 2 },
        ],
        timeZones: [
          { place: "Tokyo", name: "Asia/Tokyo" },
          { place: "Los Angeles", name: "America/Los_Angeles" },
        ],
      };
      const seen = new Set<string>();
      for (let h = 0; h < 6 * 24; h++) {
        const now = new Date(Date.UTC(2027, 1, 28, 15 + h));
        const { zone, dayIndex } = await tripNow(there, now);
        if (isDaytime(zone, now)) seen.add(`${dayIndex} ${zone}`);
      }
      expect([...seen]).toEqual(
        expect.arrayContaining([
          "0 Asia/Tokyo",
          "1 Asia/Tokyo",
          "2 America/Los_Angeles",
          "3 Asia/Tokyo",
          "4 Asia/Tokyo",
        ]),
      );
    });

    it("names the day's city, and both on the day they travel", async () => {
      const titles = async () =>
        (await notes(owner, "trip-reminder"))
          .map((n) => [n.title, n.message])
          .filter(([title]) => /day/i.test(title));
      const daytime = new Date("2027-03-10T14:00:00Z"); // 10am in New York, 2pm in London
      await starts(-2, tour);
      await runReminderSweep(daytime);
      expect(await titles()).toEqual([
        ["Day 3 in New York", "Today you go from Tokyo to New York."],
      ]);
      await NotificationModel.deleteMany({});
      await starts(-3, tour);
      await runReminderSweep(daytime);
      expect((await titles())[0][0]).toBe("Day 4 in New York");
      await NotificationModel.deleteMany({});
      await starts(-4, tour);
      await runReminderSweep(daytime);
      expect(await titles()).toEqual([
        [
          "Last day of your trip",
          "Today you go from New York to London, and it's the last day of your trip.",
        ],
      ]);
    });

    it("looks each city up once, by its own stops only, and shows the zones to nobody", async () => {
      const lookUp = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () => Response.json({ timezone: "America/New_York" }));
      try {
        const itinerary = [{ activities: [{ lat: 35.6, lon: 139.7 }] }, {}, {}, {}, {}].map(
          (d: any, i) => ({
            dayIndex: i,
            activities:
              i === 3
                ? [{ lat: 40.7, lon: -74 }]
                : i === 2
                  ? [{ type: "flight", lat: 35.5, lon: 139.8 }]
                  : (d.activities ?? []),
          }),
        );
        await TripModel.updateOne(
          { _id: trip },
          { $set: { destination: "Tokyo", days: 5, places, itinerary }, $unset: { timeZone: 1 } },
        );
        const get = () => TripModel.findById(trip).select("+timeZone +timeZones").lean() as any;
        const once = await get();
        for (let i = 0; i < 3; i++) expect(await tripZone(once, 2)).toBe("America/New_York");
        expect(String(lookUp.mock.calls[0][0])).toContain("latitude=40.7&longitude=-74");
        expect(await tripZone(await get(), 3)).toBe("America/New_York");
        expect(lookUp).toHaveBeenCalledTimes(1);
        const seen = await request(app).get(`/api/v1/trips/${trip}`).set(owner.auth);
        expect(seen.text).not.toContain("America/New_York");
      } finally {
        lookUp.mockRestore();
      }
    });
  });

  it("tells the group about a new vote once a visit, and never the voter", async () => {
    await vote(ravi, "a1", 1);
    await vote(ravi, "a2", -1);
    await vote(ravi, "a1", 0);
    await settled();
    for (const p of [owner, editor, meera]) {
      expect((await notes(p)).map((n) => n.message)).toEqual(["Ravi voted on the plan for Goa."]);
    }
    expect(await notes(ravi)).toEqual([]);
  });

  it("tells the group about a friend joining and dropping out, and never that friend", async () => {
    const kiran = await join("Kiran");
    await settled();
    for (const p of [owner, editor, ravi, meera]) {
      expect((await notes(p)).map((n) => n.title)).toEqual(["Kiran joined the trip"]);
    }
    await request(app)
      .put(`/api/v1/trips/${trip}/collaborators/me/out`)
      .set(kiran.auth)
      .send({ out: true });
    expect((await notes(ravi)).at(-1)!.title).toBe("Kiran can't make it");
    expect(await notes(kiran)).toEqual([]);
    // The organiser marks someone out: neither of the two is told.
    await NotificationModel.deleteMany({});
    await request(app)
      .put(`/api/v1/trips/${trip}/collaborators/${ravi.id}/out`)
      .set(owner.auth)
      .send({ out: true });
    expect(await notes(owner)).toEqual([]);
    expect(await notes(ravi)).toEqual([]);
    expect(await notes(meera)).toHaveLength(1);
  });

  it("switches each kind off, for guests as well", async () => {
    const set = (type: string, on: boolean) =>
      request(app).put("/api/v1/notifications/kinds").set(ravi.auth).send({ type, on });
    for (const { value } of NOTIFICATION_TYPES) expect((await set(value, false)).status).toBe(200);
    expect((await set("everything", false)).status).toBe(400);
    await starts(3);
    await runReminderSweep(NOON);
    await vote(meera, "a1", 1);
    await join("Kiran");
    await settled();
    expect(await notes(ravi)).toEqual([]);
    expect((await set("vote-updated", true)).body.mutedNotificationTypes).not.toContain(
      "vote-updated",
    );
    await vote(owner, "a1", 1);
    await settled();
    expect(await notes(ravi)).toHaveLength(1);
    // The rest of a profile stays closed to a guest.
    const other = await request(app)
      .put("/api/v1/auth/user")
      .set(ravi.auth)
      .send({ firstName: "X" });
    expect(other.status).toBe(403);
    expect((await request(app).get("/api/v1/notifications").set(ravi.auth)).status).toBe(403);
  });

  it("lets a guest's phone sign up for notifications", async () => {
    const res = await request(app)
      .post("/api/v1/push/subscribe")
      .set(ravi.auth)
      .send({
        subscription: {
          endpoint: "https://fcm.googleapis.com/fcm/send/x",
          keys: { p256dh: "k", auth: "a" },
        },
      });
    expect(res.status).toBe(201);
    expect(await PushSubscriptionModel.countDocuments({ userId: ravi.id })).toBe(1);
  });

  describe("on a phone", () => {
    const note = (who: Person, message: string, type = "vote-updated") =>
      NotificationModel.create({
        userId: who.id,
        type,
        title: "News",
        message,
        tripId: trip,
        link: `/app/trips/${trip}`,
      } as any);
    const sent = () => push.send.mock.calls.map((c: any[]) => JSON.parse(c[1]));
    const fresh = async () => {
      await settled();
      await NotificationModel.updateMany({}, { $unset: { pushHeld: 1 } });
      push.send.mockClear();
    };

    it("goes out by day, and waits for morning by night", async () => {
      await device(owner);
      const one = await note(owner, "One");
      await fresh();
      await deliver(one);
      await sendHeldPushes(NOON);
      expect(sent()).toMatchObject([{ title: "News", body: "One" }]);
      expect(push.send.mock.calls[0][2]).toMatchObject({ urgency: "high" });

      push.send.mockClear();
      const two = await note(owner, "Two");
      await fresh();
      await deliver(one);
      await deliver(two);
      await sendHeldPushes(NIGHT);
      expect(sent()).toEqual([]);
      const morning = new Date(NIGHT.getTime() + 9 * 3_600_000);
      await Promise.all([sendHeldPushes(morning), sendHeldPushes(morning)]);
      expect(sent()).toMatchObject([{ title: "2 updates on your trip to Goa", body: "News" }]);
      await sendHeldPushes(morning);
      expect(sent()).toHaveLength(1);
    });

    it("drops what waited if they left, read it, or switched it off", async () => {
      const waiting = [];
      for (const p of [owner, ravi, meera]) {
        await device(p);
        waiting.push(await note(p, "Held"));
      }
      await fresh();
      for (const n of waiting) await deliver(n);
      expect(await NotificationModel.countDocuments({ pushHeld: true })).toBe(3);
      await NotificationModel.updateOne({ userId: owner.id }, { $set: { read: true } });
      await TripModel.updateOne({ _id: trip }, {
        $pull: { collaborators: { userId: ravi.id } },
      } as any);
      await UserModel.updateOne(
        { _id: meera.id },
        { $set: { mutedNotificationTypes: ["vote-updated"] } },
      );
      await sendHeldPushes(NOON);
      expect(sent()).toEqual([]);
      expect(await NotificationModel.countDocuments({ pushHeld: true })).toBe(0);
    });

    it("makes one alert of several edits, and says nothing private in it", async () => {
      await device(editor);
      for (const title of ["Casino", "Clinic", "Bar"]) await addStop(owner, title);
      await settled();
      await sendHeldPushes(NOON);
      expect(sent()).toEqual([
        {
          title: "Itinerary updated",
          body: "Open TripMate to see 3 changes.",
          url: `/app/trips/${trip}?tab=itinerary`,
        },
      ]);
      // Still unread: the bell counts on, the phone stays quiet.
      await addStop(owner, "Museum");
      await settled();
      await sendHeldPushes(NOON);
      expect(sent()).toHaveLength(1);
      expect((await notes(editor)).map((n) => n.count)).toEqual([4]);
    });

    it("makes one alert of a morning's reminders", async () => {
      await device(owner);
      await starts(-1, {
        expenses: [{ id: "e", amount: 900, currency: "INR", category: "food", date: NOON }],
      });
      await runReminderSweep(NOON);
      await settled();
      await sendHeldPushes(NOON);
      expect(sent()).toHaveLength(1);
      expect(sent()[0].title).toBe("3 updates on your trip to Goa");
      expect(sent()[0].body).toContain("Day 2 in Goa");
      expect(JSON.stringify(sent())).not.toMatch(/90%|900|₹/);
    });

    it("sends a test only to the device that asked, day or night, for guests too", async () => {
      await device(owner);
      await device(ravi);
      const ask = (who: Person, whose: Person) =>
        request(app)
          .post("/api/v1/push/test")
          .set(who.auth)
          .send({ endpoint: `https://fcm.googleapis.com/fcm/send/${whose.id}` });
      expect((await ask(ravi, ravi)).status).toBe(200);
      expect(sent()).toMatchObject([{ title: "Notifications work", test: true }]);
      expect((await ask(ravi, owner)).status).toBe(404);
      push.send.mockRejectedValueOnce({ statusCode: 410 });
      expect((await ask(owner, owner)).status).toBe(404);
      expect(await PushSubscriptionModel.countDocuments({ userId: owner.id })).toBe(0);
      expect((await request(app).post("/api/v1/push/test").send({})).status).toBe(401);
    });
  });

  const addStop = (who: Person, title: string) =>
    request(app)
      .post(`/api/v1/trips/${trip}/itinerary/activity`)
      .set(who.auth)
      .send({ dayIndex: 0, activity: { title } });

  // One row a kind: what happens, who hears, where a tap goes, what the alert may say.
  describe("every kind", () => {
    const spend = { amount: 4321, currency: "INR", category: "Food" };
    const plan = () => `/app/trips/${trip}?tab=itinerary`;
    const journal = (title: string) =>
      request(app)
        .post("/api/v1/journal")
        .set(owner.auth)
        .send({ title, content: "c", tripId: trip });
    type Row = [
      string,
      string,
      () => Promise<unknown>,
      "all" | "members",
      () => RegExp | string,
      string,
    ];
    const rows: Row[] = [
      [
        "a stop added",
        "itinerary-updated",
        () => addStop(owner, "Secret bar"),
        "all",
        plan,
        "Secret bar",
      ],
      [
        "a stop changed",
        "itinerary-updated",
        () =>
          request(app)
            .put(`/api/v1/trips/${trip}/itinerary/activity/a1`)
            .set(owner.auth)
            .send({ dayIndex: 0, data: { title: "Secret bar" } }),
        "all",
        plan,
        "Stop a1",
      ],
      [
        "a stop removed",
        "itinerary-updated",
        () =>
          request(app)
            .delete(`/api/v1/trips/${trip}/itinerary/activity/a1`)
            .set(owner.auth)
            .send({ dayIndex: 0 }),
        "all",
        plan,
        "Stop a1",
      ],
      [
        "an expense",
        "expense-updated",
        () => request(app).post(`/api/v1/trips/${trip}/expenses`).set(owner.auth).send(spend),
        "members",
        () => `/app/trips/${trip}?tab=budget`,
        "4321",
      ],
      [
        "the budget and dates",
        "trip-updated",
        () =>
          request(app)
            .put(`/api/v1/trips/${trip}`)
            .set(owner.auth)
            .send({ budget: 7777, days: 4, destination: "Goa" }),
        "members",
        () => `/app/trips/${trip}?tab=overview`,
        "budget",
      ],
      [
        "a journal entry",
        "journal-updated",
        () => journal("My diary"),
        "members",
        () => /^\/app\/journal\/\w+$/,
        "My diary",
      ],
      [
        "a recap",
        "recap-generated",
        async () => {
          for (const t of ["1", "2", "3"]) await journal(t);
          await settled();
          await NotificationModel.deleteMany({});
          return request(app).post(`/api/v1/journal/recap/${trip}`).set(owner.auth);
        },
        "members",
        () => /^\/app\/journal\/\w+$/,
        "Our secret night",
      ],
      [
        "a packing list",
        "packing-updated",
        () => {
          vi.spyOn(MasterOrchestrator.prototype, "run").mockResolvedValueOnce({
            results: [
              {
                agent: "PackingAgent",
                success: true,
                data: { categories: [{ name: "A", items: [{ label: "Pills" }] }] },
              },
            ],
          } as any);
          return request(app).post(`/api/v1/packing/generate/${trip}`).set(owner.auth);
        },
        "members",
        () => `/app/packing?tripId=${trip}`,
        "Pills",
      ],
      ["a vote", "vote-updated", () => vote(owner, "a1", 1), "all", plan, "a1"],
    ];

    it.each(rows)("%s", async (_name, type, act, who, link, secret) => {
      const everyone = [owner, editor, ravi, meera];
      for (const p of everyone) await device(p);
      const res: any = await act();
      expect([200, 201, 204]).toContain(res.status);
      await settled();
      await sendHeldPushes(NOON);
      const heard = who === "all" ? [editor, ravi, meera] : [editor];
      for (const p of everyone) {
        const got = await notes(p);
        expect(got.map((n) => n.type)).toEqual(heard.includes(p) ? [type] : []);
        for (const n of got)
          expect(n.link).toEqual(link() instanceof RegExp ? expect.stringMatching(link()) : link());
      }
      const calls = push.send.mock.calls.map((c: any[]) => [c[0].endpoint.split("/").pop(), c[1]]);
      expect(calls.map(([id]) => id).sort()).toEqual(heard.map((p) => p.id).sort());
      for (const [, body] of calls) expect(body.replaceAll(trip, "")).not.toContain(secret);

      // Switched off: nothing in the bell, nothing on the phone.
      await NotificationModel.deleteMany({});
      push.send.mockClear();
      await UserModel.updateMany({}, { $set: { mutedNotificationTypes: [type] } });
      if (type !== "vote-updated") await act();
      await settled();
      expect(await NotificationModel.countDocuments({ type })).toBe(0);
    });

    it("being added and taken off, to that person only, with a way in", async () => {
      const kiran = await signUp("kiran@realmail.in");
      await request(app)
        .post(`/api/v1/trips/${trip}/collaborators`)
        .set(owner.auth)
        .send({ email: "kiran@realmail.in", role: "viewer" });
      await settled();
      expect(await notes(kiran, "collaborator-invite")).toMatchObject([
        {
          title: "Added to a trip",
          message: "Test User added you as a viewer on their trip to Goa.",
          link: plan(),
        },
      ]);
      expect((await notes(ravi)).map((n) => n.type)).toEqual(["member-status"]);
      expect(await notes(owner)).toEqual([]);
      await NotificationModel.deleteMany({});
      await device(kiran);
      await request(app).delete(`/api/v1/trips/${trip}/collaborators/${kiran.id}`).set(owner.auth);
      await settled();
      expect(await notes(kiran)).toMatchObject([
        { type: "collaborator-removed", link: "/app/trips" },
      ]);
      for (const p of [owner, editor, ravi]) expect(await notes(p)).toEqual([]);
      // Not at 3am, though it isn't about a trip they're on any more.
      await sendHeldPushes(NIGHT);
      expect(push.send).not.toHaveBeenCalled();
      await sendHeldPushes(NOON);
      expect(push.send).toHaveBeenCalledTimes(1);
    });

    it("doesn't call it a change when the edit form sends the same details back", async () => {
      const t: any = await TripModel.findById(trip).lean();
      const res = await request(app).put(`/api/v1/trips/${trip}`).set(owner.auth).send({
        destination: t.destination,
        budget: t.budget,
        days: t.days,
        startDate: t.startDate,
        notes: "Bring shoes",
      });
      expect(res.status).toBe(200);
      expect(await notes(editor)).toEqual([]);
    });
  });

  it("tells Atlas the date where the person is, not the server's", async () => {
    // Already the 27th in India, still the 26th in London and New York.
    const now = new Date("2026-12-26T20:20:00Z");
    expect(await todayFor(owner.id, now)).toBe("2026-12-27");
    await UserModel.updateOne({ _id: owner.id }, { timeZone: "America/New_York" });
    expect(await todayFor(owner.id, now)).toBe("2026-12-26");
    expect(await todayFor("not-an-id", now)).toBe("2026-12-27");
  });
});
