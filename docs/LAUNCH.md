# Launching Trip Rooms

For whoever deploys TripMate. Work through it in order: backup, staging, merge,
and rollback only if needed. Nothing here has been run on the live site yet.

## 1. Before anything else: a backup that works

No backup of the live database exists yet, because the two GitHub secrets were
never added. Follow [BACKUP.md](BACKUP.md): add `MONGODB_URI` and
`BACKUP_PASSPHRASE`, run **Database Backup** once by hand, and restore the
result into a scratch database. Don't merge until that has worked.

## 2. Staging

A second Render service, on its own database, for the WhatsApp test.

1. In MongoDB Atlas, create a **separate project** with its own free cluster
   and database user. A second database on the live cluster would let a
   mistake on staging reach live data. Start it empty; don't copy live users.
2. In Render, create a web service from this repo, branch
   `feat/trip-rooms-pivot`, using the `Dockerfile`. Turn auto-deploy off.
   Check first that your Render plan covers a second service.
3. Set the health check path to `/api/v1/health`.
4. Set these variables:

   | Variable                                              | Staging value                                                                                                  |
   | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
   | `NODE_ENV`                                            | `production` (secure cookies, built client)                                                                    |
   | `MONGODB_URI`                                         | the staging cluster                                                                                            |
   | `MONGODB_DB_NAME`                                     | `tripmate_staging`. Always set it: with `NODE_ENV=production` the server does not stop you using the live name |
   | `JWT_SECRET`, `SESSION_SECRET`                        | new random values, not the live ones                                                                           |
   | `FRONTEND_URL`, `BACKEND_URL`, `CORS_ALLOWED_ORIGINS` | the staging address. Link previews use it for the image                                                        |
   | `CONTACT_EMAIL`                                       | the address to give OpenStreetMap, Wikipedia and MyMemory                                                      |
   | `GEMINI_API_KEY`, `GOOGLE_API_KEY`                    | blank. Atlas and Google places stay off                                                                        |
   | Email, push, `SENTRY_DSN` and `ADMIN_EMAIL`           | blank, so staging contacts nobody                                                                              |
   | `ADMIN_SECRET`                                        | a new random value, to read the daily counts                                                                   |

5. Check on a real Android phone:
   - Create a trip and an invite, and send the link in WhatsApp. The preview
     shows the trip and a picture.
   - Open it inside WhatsApp, join with a nickname and vote. The organiser
     sees the vote without reloading.
   - Close WhatsApp and open the link again: same guest, no second join.
   - Reset the invite: the old link says it no longer works.
   - As the guest, confirm there is no budget, notes, journal or packing.

## 3. Merge checklist

Before:

- [ ] Section 1 done, and a backup taken today.
- [ ] Staging checks passed, with the owner's approval to merge and deploy.
- [ ] CI is green on the last commit of the branch.
- [ ] `CONTACT_EMAIL` is set on the live Render service. Without it, outside
      services get the site address instead and backup translation drops to
      MyMemory's smaller anonymous limit.
- [ ] `SENTRY_DSN` is set on the live Render service (section 6), and
      `ADMIN_SECRET` is set, or the daily counts can't be read.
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
- [ ] Delete the test trip, the test account and any account used to join.
- [ ] `/share/TESTPARIS1` behaves as decided above.
- [ ] Open the Windows and Android apps. Both load the live site, so they need
      no new build; check that the new version appears.
- [ ] Remove `feat/trip-rooms-pivot` from the triggers in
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

## 6. Error reporting

Off until `SENTRY_DSN` is set on the Render service.

1. Create a free Sentry account and a project of type **Node.js / Express**.
   Pick the EU or US data region when asked; it can't be changed later.
2. In the project's settings, copy the **DSN** and set it as `SENTRY_DSN` in
   Render. Use a separate project or leave it blank on staging.
3. In Sentry, under **Security & Privacy**, turn on **Prevent storing of IP
   addresses**. We never send any; this is a second lock.

What it does: the server sends its own errors, and screen crashes the browser
reports to it, up to 20 of those an hour. Each event holds the error type,
cleaned message, code locations, kind of page (`/join/:id`) and app version,
nothing else. The browser never contacts Sentry, so first load is unchanged.

Not covered: crashes on the phones of friends who joined by nickname. Their
sessions aren't allowed to send logs, and that rule was left alone.
