/** @vitest-environment node */
import cookieParser from "cookie-parser";
import express from "express";
import fs from "fs";
import request from "supertest";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { TripModel, UserModel } from "@shared/schema";
import { app } from "../../server/index";
import { collaboratorToolHandler } from "../../server/agent/tools/handlers/collaboratorToolHandler";
import { deleteUserData } from "../../server/services/deleteUserData";
import { serveStatic } from "../../server/vite";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { createTrip, createUser } from "../helpers/factories";

const API = "/api/v1";
const agreed = { over18: true, agreed: true };
let n = 0;

/** One browser: it keeps its cookies, like a phone does. */
async function account(firstName: string) {
  const who = request.agent(app);
  const email = `left${n++}@example.com`;
  const res = await who.post(`${API}/auth/signup`).send(createUser({ email, firstName }));
  return Object.assign(who, { id: res.body.user.id as string, email });
}

describe("coming back by the link you left with", () => {
  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());
  beforeEach(async () => await clearDB());

  async function seed() {
    const owner = await account("Asha");
    const trip = await owner
      .post(`${API}/trips`)
      .send({ ...createTrip(owner.id), destination: "Zanzibar" });
    const id = trip.body.id as string;
    const link = async (body = {}) =>
      (await owner.post(`${API}/trips/${id}/invite`).send(body)).body.inviteToken as string;
    return { owner, id, link, token: await link() };
  }
  const look = (who: any, token: string) => who.get(`${API}/trips/invite/${token}`);
  const join = (who: any, token: string, name = "Ravi") =>
    who.post(`${API}/trips/invite/${token}/join`).send({ displayName: name, ...agreed });
  const leave = (who: any, id: string) => who.delete(`${API}/trips/${id}/collaborators/me`);
  const shut = async (who: any, token: string) => {
    for (const res of [await look(who, token), await join(who, token)]) {
      expect(res.status).toBe(404);
      expect(res.body.code).toBe("LEFT_TRIP");
      expect(res.text).not.toMatch(/Zanzibar|Asha|Ravi/);
    }
  };
  const members = async (id: string) =>
    (await TripModel.findById(id).lean())!.collaborators!.map((c: any) => String(c.userId));

  it("is shut for a nickname guest, and nobody else", async () => {
    const { token, id } = await seed();
    const guest = request.agent(app);
    expect((await join(guest, token)).status).toBe(200);
    const left = await leave(guest, id);
    expect(left.status).toBe(200);
    const kept = [left.headers["set-cookie"]].flat().find((c) => c.startsWith("left_trips="))!;
    expect(kept).toMatch(/Max-Age=31536000/); // outlives the browser being closed
    expect(kept).toMatch(/HttpOnly/);
    await shut(guest, token);
    expect(await members(id)).toHaveLength(0);

    const other = request.agent(app);
    expect((await look(other, token)).body.destination).toBe("Zanzibar");
    expect((await join(other, token, "Zoya")).status).toBe(200);
  });

  it("is shut for an account, on any device, signed in or not on this one", async () => {
    const { token, id } = await seed();
    const ravi = await account("Ravi");
    await join(ravi, token);
    await leave(ravi, id);
    await shut(ravi, token);

    const phone = request.agent(app);
    await phone
      .post(`${API}/auth/signin`)
      .send({ email: ravi.email, password: createUser().password });
    await shut(phone, token);

    expect((await ravi.post(`${API}/auth/signout`)).status).toBe(200);
    expect((await ravi.get(`${API}/auth/profile`)).status).toBe(401);
    await shut(ravi, token);
  });

  it("doesn't mistake someone else's account on a shared computer for the one that left", async () => {
    const { token, id } = await seed();
    const shared = await account("Ravi");
    await join(shared, token);
    await leave(shared, id);
    await shared
      .post(`${API}/auth/signup`)
      .send(createUser({ email: "sister@example.com", firstName: "Meera" }));
    expect((await look(shared, token)).status).toBe(200);
  });

  it("says nothing in the page itself", async () => {
    const { token, id } = await seed();
    const guest = request.agent(app);
    await join(guest, token);
    const cookie = [(await leave(guest, id)).headers["set-cookie"]].flat().join("; ");
    const html = "<html><head><title>TripMate</title></head><body></body></html>";
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    vi.spyOn(fs.promises, "readFile").mockResolvedValue(html);
    const site = express().use(cookieParser());
    serveStatic(site as any);
    vi.restoreAllMocks();
    vi.spyOn(fs.promises, "readFile").mockResolvedValue(html);
    const page = await request(site).get(`/join/${token}`).set("Cookie", cookie);
    expect(page.status).toBe(302);
    expect(page.headers.location).toBe("/");
    expect(page.text).not.toContain("Zanzibar");
    expect((await request(site).get(`/join/${token}`)).text).toContain("Zanzibar");
    vi.restoreAllMocks();
  });

  it("opens again only when the organiser allows it", async () => {
    const { owner, token, id } = await seed();
    const guest = request.agent(app);
    await join(guest, token);
    const other = await account("Meera");
    await join(other, token);
    await leave(guest, id);

    expect((await other.get(`${API}/trips/${id}/left`)).status).toBe(404);
    const list = await owner.get(`${API}/trips/${id}/left`);
    expect(list.body).toEqual([{ id: expect.any(String), name: "Ravi", at: expect.any(String) }]);
    const back = `${API}/trips/${id}/left/${list.body[0].id}`;
    expect((await other.delete(back)).status).toBe(404);
    await shut(guest, token);

    expect((await owner.delete(back)).status).toBe(200);
    expect((await owner.get(`${API}/trips/${id}/left`)).body).toEqual([]);
    expect((await join(guest, token)).status).toBe(200);
    expect(await members(id)).toHaveLength(2);
  });

  it("is about that link: a new one from the organiser works", async () => {
    const { token, id, link } = await seed();
    const guest = request.agent(app);
    await join(guest, token);
    await leave(guest, id);
    const fresh = await link({ rotate: true });
    expect(fresh).not.toBe(token);
    expect((await look(guest, fresh)).status).toBe(200);
  });

  it("stays shut after that account is deleted, without keeping who it was", async () => {
    const { token, id } = await seed();
    const ravi = await account("Ravi");
    await join(ravi, token);
    await leave(ravi, id);
    await deleteUserData(ravi.id);
    await UserModel.deleteOne({ _id: ravi.id });
    const kept = await TripModel.findById(id).select("left").lean();
    expect(JSON.stringify(kept!.left)).not.toMatch(new RegExp(`${ravi.id}|Ravi`));
    await shut(ravi, token);
  });

  it("is shut for people the organiser removes, until they're allowed back", async () => {
    const { owner, token, id } = await seed();
    const guest = request.agent(app);
    const guestId = (await join(guest, token)).body.user.id;
    const ravi = await account("Meera");
    await join(ravi, token);
    for (const who of [guestId, ravi.id])
      expect((await owner.delete(`${API}/trips/${id}/collaborators/${who}`)).status).toBe(200);
    await shut(guest, token);
    // Their visit ends, and it's still the same browser.
    expect((await guest.get(`${API}/auth/profile`)).status).toBe(401);
    await shut(guest, token);
    await shut(ravi, token);
    await ravi.post(`${API}/auth/signout`);
    await shut(ravi, token);

    const list = (await owner.get(`${API}/trips/${id}/left`)).body;
    expect(list.map((l: any) => l.name)).toEqual(["Ravi", "Meera"]);
    await owner.delete(`${API}/trips/${id}/left/${list[0].id}`);
    expect((await join(guest, token)).status).toBe(200);
    await shut(ravi, token);
  });

  it("is shut for someone Atlas removed for the organiser", async () => {
    const { owner, token, id } = await seed();
    const ravi = await account("Ravi");
    await join(ravi, token);
    const args = { tripId: id, action: "remove" as const, collaboratorId: ravi.id };
    expect((await collaboratorToolHandler(args, owner.id)).success).toBe(true);
    await shut(ravi, token);
  });

  it("never sends the list of who left with the trip", async () => {
    const { owner, token, id } = await seed();
    const guest = request.agent(app);
    await join(guest, token);
    await leave(guest, id);
    for (const url of [`/trips/${id}`, "/trips", `/trips/${id}/collaborators`]) {
      const res = await owner.get(API + url);
      expect(res.status).toBe(200);
      expect(res.text).not.toContain('"left"');
    }
  });

  it("joining twice with an account keeps one place", async () => {
    const { token, id } = await seed();
    const ravi = await account("Ravi");
    await join(ravi, token);
    expect((await join(ravi, token)).body.tripId).toBe(id);
    expect(await members(id)).toEqual([ravi.id]);
  });
});
