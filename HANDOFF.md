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

- Truth, planner, home and map work (25 December 2026), all open and unmerged. Merge order: #14 honest costs, #15 planner flow, #17 planner map; #12 trip photo, then #16 home and trips; #18 audit any time. No text conflicts between any of them. All of them merged together in a throwaway checkout: types and build clean, 737 of 737 tests. Findings: `docs/AUDIT.md`.

- Trip Rooms on `feat/trip-rooms-pivot`: merged to `main` by PR 8 on 25 December 2026. Check the "After" list in `docs/LAUNCH.md`. Backup, merge, live check and rollback steps are in `docs/LAUNCH.md`.

- `fix/guest-room-live-bugs`: merged to `main` by PR 10 on 25 December 2026, live and healthy.

- `feat/guest-signup`: a trip guest can create an account and keep their place, votes and out status. Built, security reviewed and checked in a local browser (628 of 628 tests); waiting for the owner's yes to merge.

- Persona swarm (`feat/persona-swarm`) stays local, unmerged, not to be pushed.

## Exact next command

`gh pr view 14`, then merge in the order above once the owner agrees. `feat/guest-signup` was merged as #11. Also the "After" list in `docs/LAUNCH.md` section 3, on a real phone, then the weekly room health query (section 5).

## Blocked on / decisions

- #12 to #18: no merge without the owner's yes. #13 (Mongoose 9) also needs MongoDB 4.4 or newer confirmed.
- Costs, drafts and place lookups were only tested with fixed answers. One real draft per planner path is still to do, and needs the owner's yes.
- Atlas summary + iteration cap are unit-tested only; a live check spends AI credit.
- Owner decisions: share ID `TESTPARIS1`, `SENTRY_DSN` (`docs/LAUNCH.md` section 6), Mongoose 9 (after the merge, own branch) and jsdom 29. An uptime monitor needs an owner account; set Render's health check path to `/api/v1/health`.
