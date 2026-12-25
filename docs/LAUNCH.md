# Launching Trip Rooms

For whoever deploys TripMate. Work through it in order: backup, merge, live
checks, and rollback only if needed.

## 1. Before anything else: a backup that works

Done on 25 December 2026: the backup ran and decrypts. Still worth doing: restore
it into a scratch database, as [BACKUP.md](BACKUP.md) describes. Take a new one
before any later merge or rollback.

## 2. No staging

Owner's decision, 25 December 2026: there is no staging service. The phone and
WhatsApp checks happen on the live site right after deploy (section 3, "On a
real phone"). That makes the backup in section 1 the only safety net, and
section 4 the way back, so read section 4 before merging.

## 3. Merge checklist

Before:

- [ ] Section 1 done, and a backup taken today.
- [ ] The owner has said to merge and deploy.
- [ ] CI is green on the last commit of the branch.
- [ ] `CONTACT_EMAIL` is set on the live Render service. Without it, outside
      services get the site address instead and backup translation drops to
      MyMemory's smaller anonymous limit.
- [ ] `ADMIN_SECRET` is set, or the daily counts can't be read. `SENTRY_DSN`
      (section 6) can come later; the launch goes ahead without it.
- [ ] `FRONTEND_URL` on the live service is the live address. Link previews
      use it for the picture.
- [ ] The live service has `MONGODB_DB_NAME` unset or `tripmate`, and its
      health check path is `/api/v1/health`.
- [ ] **Share ID `TESTPARIS1`.** An old test script on `main` could make a
      trip to Paris public under this ID. The script is now read-only, but
      merging does not undo what it did. Look for the trip. If it is public
      and shouldn't be, its owner turns sharing off in the app, or the
      project owner approves a change to that one trip.
- [ ] Note the current live commit and Render deploy, for rollback.

Merge and deploy:

- [ ] Open a pull request to `main` and merge it with a merge commit, so one
      revert undoes it. Check whether Render deploys `main` by itself.
- [ ] No data migration runs. The four startup migrations are the ones already
      on `main`, and each runs once. New trip and user fields are optional;
      Mongoose adds one unique index on `trips.inviteToken`, which skips trips
      without an invite.

After:

- [ ] `/api/v1/health` answers 200 and the log has no index error.
- [ ] Sign in, open an existing trip, and check its itinerary, budget and photo.
- [ ] Sign up a **test account** (an `@example.com` address) and create the
      smoke test trip with it. Never use a real account's trip: its guest and
      vote would count towards the target. Create an invite, join from another
      browser and vote.
- [ ] Read the daily counts (section 5). They must not have gone up for it.
- [ ] On a real phone, with the same test account's trip, before deleting it:
  - Send the invite link in WhatsApp. The preview shows the trip and a picture.
  - Open it inside WhatsApp, join with a nickname and vote. The organiser sees
    the vote without reloading.
  - Close WhatsApp and open the link again: same guest, no second join.
  - As the guest, confirm there is no budget, notes, journal or packing. If any
    of these show, go to section 4 at once.
  - Reset the invite: the old link says it no longer works.
- [ ] Delete the test trip, the test account and any account used to join.
- [ ] `/share/TESTPARIS1` behaves as decided above.
- [ ] Open the Windows and Android apps. Both load the live site, so they need
      no new build; check that the new version appears.
- [x] Remove `feat/trip-rooms-pivot` from the triggers in
      `.github/workflows/ci.yml`.
- [ ] Watch the log for a day.

## 4. Rollback

**Do not only redeploy the old version.** `main` before this merge has no
limits for people who joined by invite link. Tested locally: on that version an
invited guest can read the trip's budget, expenses and invite token.

If the problem is small, fix it on the new version instead. Otherwise:

1. Take a backup (**Database Backup**, Run workflow).
2. In `mongosh`, on the live database and with the owner's approval, set
   invited people aside. They lose access until step 6; votes are kept. It
   prints how many are left to remove.

   ```js
   // Save each invited person once. Running this again adds, never overwrites.
   db.trips.aggregate([
     { $match: { "collaborators.joinedVia": "invite" } },
     { $unwind: "$collaborators" },
     { $match: { "collaborators.joinedVia": "invite", "collaborators.role": "viewer" } },
     {
       $project: {
         _id: { trip: "$_id", user: "$collaborators.userId" },
         person: "$collaborators",
       },
     },
     { $merge: { into: "rollback_invited", whenMatched: "keepExisting" } },
   ]);
   // Remove only people who are saved.
   db.rollback_invited.find().forEach((s) => {
     db.trips.updateOne(
       { _id: s._id.trip },
       { $pull: { collaborators: { userId: s._id.user, joinedVia: "invite", role: "viewer" } } },
     );
   });
   print(
     "left:",
     db.trips.countDocuments({
       collaborators: { $elemMatch: { joinedVia: "invite", role: "viewer" } },
     }),
   );
   ```

3. In Render, roll back to the deploy noted before the merge.
4. As soon as the old version is live, run the whole block from step 2 again.
   It saves and removes anyone who joined in between; until then those few
   people could see the budget. It must print `left: 0`. Nobody new can join
   on the old version, so once is enough.
5. Revert the merge on `main`, so the next deploy doesn't bring it back.
   Check `/api/v1/health` and open a trip.
6. When Trip Rooms is live again, put everyone from steps 2 and 4 back. People
   who have deleted their account since stay out.

   ```js
   db.rollback_invited.find().forEach((s) => {
     if (!db.users.countDocuments({ _id: s._id.user })) return;
     db.trips.updateOne(
       { _id: s._id.trip, "collaborators.userId": { $ne: s._id.user } },
       { $push: { collaborators: s.person } },
     );
   });
   ```

   Open a trip that had guests and check they are there. Then remove the saved
   list, so a later rollback starts clean: `db.rollback_invited.drop()`.

What to expect on the old version:

- Browsers move back by themselves on the next visit, and saved maps are kept.
  Tested locally in both directions.
- Invite links stop working.
- Trip photos found through Google may be missing, because the old version
  can't look a photo up by place ID.

## 5. Reading the daily counts

Four daily totals in our own database: **trips created, invites shared, guests
joined, first votes**. A fifth, **groupTrips**, counts distinct trips where
someone who joined by the invite link, with or without an account, has voted.
That is the success metric. Votes by the organiser, or by people the organiser
added by email, don't make a group trip.

```sh
curl -H "x-admin-secret: $ADMIN_SECRET" "https://<site>/api/v1/counts/daily?days=30"
```

`groupTripsSoFar` is the count of distinct trips since launch. Days are in UTC.

- Only a number per event per day is stored: no user, trip, place, address or
  device. A mark on the trip stops it counting twice and is deleted with it.
- Left out: trips owned by test accounts (`server/utils/testAccounts.ts`) or by
  people without an account, and anything a test account does on a real trip.
  A tester who joins by nickname can't be told apart, so test on a trip owned
  by a test account.
- Shares and first votes count once per trip. A share is the organiser
  copying the link; we can't see whether it was sent. Any member's vote can be
  the first vote.
- Counting starts at deploy. Earlier trips and votes aren't added.
- The total never goes down: a friend who drops out or leaves doesn't undo it.
- **Subtract the owner's own test.** The owner tried a Hyderabad trip with a
  friend's link on 25 December 2026. If the trip belongs to their normal
  account and the friend voted, it is in `groupTripsSoFar` and in the room
  health query below: take one trip off each.

### Room health: size and 48-hour death

The daily counts can't answer the kill rule in `docs/TRIPROOM.md`. This query
can, within the limits below. It only reads; run it in `mongosh` with a
**read-only** database user. Run it every week and keep the output.

```js
const HOURS_48 = 48 * 3600 * 1000;
const average = (list) =>
  list.length ? +(list.reduce((a, b) => a + b, 0) / list.length).toFixed(2) : null;

// Real trips whose invite was shared. Only sizes and times are printed.
const rooms = db.trips
  .find(
    { "counted.shared": true },
    {
      updatedAt: 1,
      counted: 1,
      "collaborators.userId": 1,
      "collaborators.joinedVia": 1,
      "collaborators.joinedAt": 1,
      "collaborators.out": 1,
    },
  )
  .toArray()
  .map((t) => {
    const people = t.collaborators || [];
    const invited = people.filter((c) => c.joinedVia === "invite");
    if (!invited.length) return { funnel: !!t.counted.guestVoted, empty: true };
    // Only people who are going count. The room still starts at its first join.
    const going = invited.filter((c) => !c.out);
    const joins = going.map((c) => +c.joinedAt);
    // A nickname guest's session is refreshed when they come back.
    const visits = db.sessions
      .find(
        { userId: { $in: going.map((c) => c.userId).filter((id) => /^guest_/.test(id)) } },
        { updatedAt: 1 },
      )
      .toArray()
      .map((s) => +s.updatedAt);
    const start = Math.min(...invited.map((c) => +c.joinedAt));
    return {
      funnel: !!t.counted.guestVoted,
      size: 1 + people.filter((c) => !c.out).length,
      old: Date.now() - start > HOURS_48,
      died: Math.max(+t.updatedAt, ...joins, ...visits) - start <= HOURS_48,
    };
  });

const health = (list) => {
  const seen = list.filter((r) => !r.empty);
  const old = seen.filter((r) => r.old);
  return {
    rooms: list.length,
    averageSize: average(seen.map((r) => r.size)),
    olderThan48h: old.length,
    diedWithin48h: old.filter((r) => r.died).length,
    noGuestsLeftToMeasure: list.length - seen.length,
  };
};
printjson({
  fullFunnel: health(rooms.filter((r) => r.funnel)),
  sharedButNoGuestVote: health(rooms.filter((r) => !r.funnel)),
});
```

How it counts:

- **Full funnel:** a guest who joined by the link has voted. Test accounts'
  trips are left out, as above.
- **Size:** the organiser plus everyone who is going now, however they joined.
  People marked out aren't counted. A room where everyone dropped out has size 1.
- **Died within 48 hours:** no change to the trip, and no join or return by a
  guest who is going, later than 48 hours after the first guest joined.
  Dropping out and coming back don't count as a change.

What it can't measure:

- **Finished trips.** Nickname guests are deleted about a week after a trip
  ends. Rooms with no guest left show as `noGuestsLeftToMeasure`; rooms that
  lost only some guests look smaller than they were. That is why it's weekly.
- **People who left** or were removed, and rooms whose trip was deleted.
- **Return visits by people with an account,** the organiser included. We
  store no visits per trip, so a room they only looked at can count as dead.
- **Exact return times.** A guest's return is noted at most once a day, so a
  visit just after 48 hours can be missed. A guest on two trips counts as
  returning to both.
- **What changed.** Any saved change counts as life, including the organiser
  working alone, a budget entry, copying the invite link again, or the app
  repairing an old plan.
- **The same person twice.** Someone who rejoins from another device counts as
  two people.

So deaths are partly overstated (missed visits) and partly understated (the
organiser editing alone). Treat them as a prompt to talk to trip leads, not as
proof.

## 6. Error reporting

Off until `SENTRY_DSN` is set on the Render service.

1. Create a free Sentry account and a project of type **Node.js / Express**.
   Pick the EU or US data region when asked; it can't be changed later.
2. In the project's settings, copy the **DSN** and set it as `SENTRY_DSN` in
   Render. Leave it blank locally.
3. In Sentry, under **Security & Privacy**, turn on **Prevent storing of IP
   addresses**. We never send any; this is a second lock.

What it does: the server sends its own errors, and screen crashes the browser
reports to it, up to 20 of those an hour. Each event holds the error type,
cleaned message, code locations, kind of page (`/join/:id`) and app version,
nothing else. The browser never contacts Sentry, so first load is unchanged.

Not covered: crashes on the phones of friends who joined by nickname. Their
sessions aren't allowed to send logs, and that rule was left alone.
