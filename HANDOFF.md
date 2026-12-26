# Handoff

## Done and verified

- 2026-10-21/22: all 7 audit P0s plus follow-ups, live-verified on production.
- 2026-11-02: audit P1/P2 batch pushed and live-checked with zero AI calls (details in CONTEXT.md).
- 2026-11-03: independent review of that batch done, all 7 fixable findings fixed; light/dark contrast sweep clean. Gate: typecheck clean, build clean, 234/234 tests.

- 2026-11-03 (later): Trip Map + Offline Maps fixed and live-verified, Windows-app notifications, Atlas token-count fix, nightly backup workflow, dependency upgrades, dead-code removal. Gate: 233/233 tests.

- 2026-11-03 (triage): all READY items from the triage list plus share revoke/public allowlist fixed and pushed; test suite no longer spends AI credit. Gate: 261/261.

- 2026-11-03 (night): Budget tab now includes a getting-there-and-back estimate (`1a49211`). Gate: 270/270.

- 2026-11-04..11: full-audit fixes (everything except Atlas) in 9 commits `f2fcab5`..`a6f94ce`, gate 297/297, typecheck/build clean, Node 22 Docker deploy confirmed healthy. Independent review and a zero-AI live re-check on production done; their findings fixed in `b9c7f16` and `ba2544c` and re-verified live (expense rows at 390, duration-0, status stamp border, invalid feedback 400). Gate 303/303.

## In progress

- Trip Rooms on `feat/trip-rooms-pivot`: merged to `main` by PR 8 on 25 December 2026. Check the "After" list in `docs/LAUNCH.md`. Backup, merge, live check and rollback steps are in `docs/LAUNCH.md`.

- `fix/guest-room-live-bugs`: merged to `main` by PR 10 on 25 December 2026, live and healthy.

- `feat/guest-signup`: a trip guest can create an account and keep their place, votes and out status. Merged to `main` by PR 11 on 25 December 2026.

- 25 December 2026: #19 (unknown-country emergency wording), #12 (photo on scroll) and #14 (honest budget) merged to `main` with the owner's override, each live and healthy.

- 26 December 2026: #24 (CI on stacked PRs), #25 (headline letters in WebKit, vote box, place suggestions), #22 (landing sunrise), #15 (planner: Cancel, packing, one emergency list), #17 (planner map), #16 (home and trip cards), #20 (invite headline) and #21 (empty seat, all-voted dot) merged to `main` in that order with the owner's override. Signed-in screens were checked locally, not on live; no real phone yet. Still open, not to merge without the owner's yes: #23 logo (droppable) and #13 Mongoose 9.

- Offline maps are built on `feat/offline-maps` (OpenFreeMap with MapLibre; open PR, not merged). Limits from its terms (https://openfreemap.org/tos/, read 26 December 2026): 3,000 tiles and 50 MB per download, 4 requests at a time, each started by a person. Not tried on a real phone in airplane mode yet.

- `chore/mongoose-9`: Mongoose 8.24 to 9.13, MongoDB driver 6.22 to 7.9. 616/616 tests, and checked against records written by the old version. PR open to `main`, waiting for the owner's yes. Check the live database's server version first (4.4 or newer).

- Persona swarm (`feat/persona-swarm`) stays local, unmerged, not to be pushed.

## Exact next command

`gh run list --workflow db-backup.yml --event schedule --limit 1`: the first scheduled backup since the secrets were added must succeed. Still open: the "After" list in `docs/LAUNCH.md` section 3, on a real phone, then the weekly room health query (section 5).

## Blocked on / decisions

- All open PRs: no merge without the owner's yes. #13 needs MongoDB 4.4 or newer in Atlas.
- Atlas summary + iteration cap are unit-tested only; a live check spends AI credit.
- Owner decisions: share ID `TESTPARIS1`, `SENTRY_DSN` (`docs/LAUNCH.md` section 6), Mongoose 9 (after the merge, own branch) and jsdom 29. An uptime monitor needs an owner account; set Render's health check path to `/api/v1/health`.
