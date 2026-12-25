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

- Open on 25 December 2026, all based on `main` except #17 (on #15), none to merge without the owner's yes: #24 CI on stacked PRs, #25 headline letters in WebKit and the vote box, #22 landing sunrise, #15 planner (Cancel, packing, one emergency list), #17 planner map, #16 home and trip cards, #20 invite headline, #21 empty seat and all-voted dot, #23 logo (droppable), #13 Mongoose 9. Merge order: as listed. Merged together locally in that order without conflicts. Gate on that combination: 781/781, types and build clean. Not checked on a real phone.

- Offline maps not built: OpenTopoMap gives no permission for a download feature. The owner approved OpenFreeMap with MapLibre on 25 December 2026, to be built only after the open PRs are merged. Limits from its terms (https://openfreemap.org/tos/): 3,000 tiles and 50 MB per download, 4 requests at a time. Do not start it before then.

- Persona swarm (`feat/persona-swarm`) stays local, unmerged, not to be pushed.

## Exact next command

`gh pr checks 24`, then #24 and #25 once the owner agrees. After #15 merges, set #17's base to `main` with `gh pr edit 17 --base main`. Still open: the "After" list in `docs/LAUNCH.md` section 3, on a real phone, then the weekly room health query (section 5).

## Blocked on / decisions

- All open PRs: no merge without the owner's yes. #13 needs MongoDB 4.4 or newer in Atlas.
- Atlas summary + iteration cap are unit-tested only; a live check spends AI credit.
- Owner decisions: share ID `TESTPARIS1`, `SENTRY_DSN` (`docs/LAUNCH.md` section 6), Mongoose 9 (after the merge, own branch) and jsdom 29. An uptime monitor needs an owner account; set Render's health check path to `/api/v1/health`.
