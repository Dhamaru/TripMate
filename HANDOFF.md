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

- Trip Rooms on `feat/trip-rooms-pivot`: built, tested and pushed; CI runs on it. Not merged or deployed. Backup, merge, live check and rollback steps are in `docs/LAUNCH.md`.

- Persona swarm (`feat/persona-swarm`) stays local, unmerged, not to be pushed.

## Exact next command

`gh workflow run db-backup.yml`, once the owner has added the two backup secrets (`docs/BACKUP.md`). Then the owner replies "backup done, merge", and the pull request to `main` is merged. No staging: phone checks run on the live site after deploy. Atlas audit items are deliberately untouched until the owner says otherwise; owner-only items are listed in CONTEXT.md.

## Blocked on / decisions

- Atlas summary + iteration cap are unit-tested only; a live check spends AI credit.
- Owner decisions: month-one date and kill rule for the Decision Record, backup secrets, share ID `TESTPARIS1`, `SENTRY_DSN` (`docs/LAUNCH.md` section 6), Mongoose 9 (after the merge, own branch) and jsdom 29. An uptime monitor needs an owner account; set Render's health check path to `/api/v1/health`.
