# TripMate — Trip Rooms Pivot

## RULES

- Branch: `feat/trip-rooms-pivot`
- Push only this branch. No merge or deploy without asking.
- Tests first for permissions and data.
- Never weaken a test.
- Guests are deny by default.
- Read only needed files.
- No pasted diffs.
- Reports under 150 words.

## STATUS

PR 8 merges this to `main` on 25 December 2026. Next: the live checks and the WhatsApp link test (no staging). Steps, merge checklist and rollback are in `docs/LAUNCH.md`.

## REDESIGN CHECKLIST

Tick a screen only after looking at it at 390px and 1440px, in the approved look.

Stage 1

- [x] Join invite
- [x] Join: expired, missing, offline
- [x] Guest room

Stage 2, shared

- [x] App frame: header, tab bar, tools sheet, notifications
- [x] Controls, dialogs, toasts, empty, loading, error states

Stage 3

- [x] Home
- [x] Trips
- [x] Trip view: plan
- [x] Trip view: map
- [x] Trip view: budget
- [x] Trip view: other tabs and dialogs
- [x] Trip room for friends with accounts, no app frame
- [x] Planner
- [x] Planner: import a plan

Stage 4

- [x] Landing story, skip, reduced motion
- [x] Sign in
- [x] Sign up
- [x] Forgot password
- [x] Reset password
- [x] Open Graph preview for invite links

Stage 5

- [x] Journal
- [x] Journal entry
- [x] Tools
- [x] Features
- [x] Maps
- [x] Packing
- [x] Currency
- [x] Weather
- [x] Translate
- [x] Emergency
- [x] Feedback
- [x] Profile
- [x] Profile photo crop
- [x] Sessions
- [x] Help
- [x] Privacy
- [x] Terms
- [x] Contact
- [x] Shared trip
- [x] Not found
- [x] App error screen
- [x] Atlas panel

Second pass: scroll hero and overview. Tick only after the owner approves.

- [x] Join
- [x] Guest room
- [x] Trip overview, group and solo, with "Before you go"
- [x] Sign in and sign up
- [x] Landing: any traveller first, group vote second, hold progress, initials on votes
- [x] Heading sizes on every other screen

After those screens, in this order:

- [x] Photos: hand-picked, then Wikipedia, then Google Places, then poster. Landscape, 1200px or wider for banners, credit shown. Save the Google place ID, not the photo reference.
- [x] Maps: hide offline download and export, keep saved data. Replace in-app turn-by-turn with a Google Maps directions link.
- [x] Decision Record: solo and family added, Trip Rooms metric unchanged, offline maps parked.

## DECISION RECORD

24 December 2026.

**1. Solo and family travellers are part of the product.** The landing page and trip overview speak to any traveller first and to groups second. Why: most of the app (plan, "Before you go", budget, packing) is just as useful to one person, and a solo planner may invite friends to the next trip. Cost: the opening message is less sharp about groups.

**2. The success metric is unchanged: Trip Rooms.** We judge the product by groups that get from invite to votes: trip created, invite shared, guest joined, first vote. Solo use is welcome but doesn't count as success, and work on Trip Rooms goes first. How they are measured is in decision 4.

This resets **DR-005** (written 12 July 2026). Its checkpoint of 12 November 2026 was missed because Trip Rooms wasn't live. The new dates are agreed with the co-founder.

- **Month one starts:** 25 December 2026, the day PR 8 goes live.
- **Month-four kill checkpoint:** 25 April 2027.
- **Month-six target:** 150 real Trip Rooms trips by 25 June 2027.
- **Kill rule, unchanged:** if 40-50 rooms have been through the full funnel by month four and average room size is below 3, or rooms consistently die within 48 hours (no edits, joins or return visits), we re-examine the trip lead's real problem or stop. No new features and no extension without new evidence.
- **How to check it:** the room health query in `docs/LAUNCH.md` section 5, which also says what it can't measure. Run it every week: guests who joined by nickname are deleted about a week after a trip ends, and their room can't be measured afterwards.

**3. Offline maps are parked.** Downloading and exporting are hidden (`CAN_DOWNLOAD` in `OfflineMaps.tsx`). Maps people already saved still open and can be deleted. In-app turn-by-turn is replaced by a Google Maps link. Why: phones already do both better, and neither helps a group decide. Look again if travellers ask for offline maps, or if a map provider that allows bulk downloads is chosen.

25 December 2026.

**4. We count in our own database. This replaces the PostHog plan.** The app keeps daily totals of trips created, invites shared, guests joined and first votes, plus the number of distinct real trips where a guest who joined by the invite link has voted. The organiser's own vote, or one from someone added by email, isn't enough. That last number is the Trip Rooms metric. Why: these five numbers answer the question we have, and they need no cookie, consent prompt, extra script or outside company holding travellers' data. Cost: totals only, so no per-person paths, retention or replays, and test accounts are recognised by email address alone. Look again if we need to know why groups drop out, not just where. How to read them: `docs/LAUNCH.md`.

**5. Group chat is parked until the month-four checkpoint (25 April 2027).** We build neither chat nor comments now. Why: friends already have a group chat, and the invite link is made to be dropped into it. Look again earlier only if real groups ask for it, and then try comments on a stop first, because that is the smaller step and stays about the plan.

**6. People can drop out, and the numbers count only people who are going.** Anyone but the organiser can say "Can't make it" and come back with their votes, or leave for good. The organiser can mark someone out for them. What this does to **DR-005**:

- **Room size gets stricter.** Someone who is out no longer counts, just as someone who left never did. An average can fall below 3 where it would have stayed above it. The threshold of 3 doesn't change: it was always about people who are really going.
- **48-hour deaths get slightly stricter.** A visit by someone who is out isn't a sign of life, and neither is dropping out or coming back.
- **The group trip count never falls.** A trip counts once, on its first vote by someone who joined by the link, whatever happens later. The 40-50 rooms and the 150-trip target aren't affected.

**7. Trip photos: ours first, then Wikipedia, then Google.** Goa, Jaipur, Manali, Ooty, Pondicherry, Munnar, Varanasi and Hyderabad have hand-picked, credited photos and their own WhatsApp cards. Everywhere else uses Wikipedia, and Google only when Wikipedia has no usable landscape photo. Why: side by side for five places, Google's photos were ordinary visitor snapshots, with signboards and adverts in view, and each one costs calls. We never show cremations or funerals. Agreed 25 December 2026.

## LATER

Agreed but not started. Each needs the owner's go-ahead.

- [ ] Mongoose 9: built on `chore/mongoose-9`, PR open, waiting for the owner's yes to merge.
- [ ] jsdom upgrade (tests only).
- [ ] Sentry setup on Render: `docs/LAUNCH.md` section 6.
- [ ] Live check of AI drafting, weather and currency. None of them has been tested on the live site.

## BROWSER TEST

`tests/e2e/fixall-batch.spec.ts` runs against a local server with a throwaway database. Its header lists the settings. It creates and deletes trips, so never aim it at the live site without the owner's say-so.

## KNOWN LIMITS

- A guest is a cookie on one device. Clearing cookies or switching device lets the same person join again as a new guest and vote a second time. Signing in with an account avoids it.
- A guest can create an account and keep their place, votes and going or out status, but only with email and password, and only from the device they joined on. They can't move their place to an account they already have, and Google sign-up isn't offered to them. If their guest session has already ended, signing up makes an ordinary new account without the trip.
- Removing someone offers to reset the link in the same step, for a guest who might open it in another browser.
- Someone who leaves or is removed can't rejoin by the link the trip had then, until the organiser presses "Allow back" or makes a new link. An account is recognised anywhere; a nickname guest only in the browser they used (`server/services/leftTrip.ts`).
