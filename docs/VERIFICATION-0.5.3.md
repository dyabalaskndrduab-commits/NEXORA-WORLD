# NEXORA backend 0.5.3 verification record

## Scope

This backend-only milestone persists private-room definitions, invite codes, host account IDs, and account membership reservations in PostgreSQL. Online presence, coordinates, pending reconnect timers, and chat messages remain transient.

## Local checks performed

- `node --check` passed for every backend source and test JavaScript file.
- Backend unit tests: 30 passed, 0 failed.
- The PostgreSQL integration test was discovered but skipped because this environment has no `DATABASE_URL` or PostgreSQL service.
- The GitHub Actions workflow YAML parsed successfully.
- `npm install --package-lock-only --offline` completed successfully.
- Full dependency installation could not be completed offline because the npm cache does not contain `xtend@4.0.2`; no `node_modules` directory was produced.
- Android source was unchanged; no new APK was built.

## Required CI verification

The pull-request workflow starts PostgreSQL 16, applies `001_accounts.sql` and `002_private_rooms.sql` in order, runs the 30 database-independent unit tests, then runs the PostgreSQL restart integration test before the Android build.

## Operational constraints

- Production requires `DATABASE_URL`, `DATABASE_SSL=require`, `JWT_SECRET`, and all migrations.
- Room persistence uses a transaction and a PostgreSQL advisory lock, but the in-memory room manager is single-writer. Run one active backend instance until distributed Socket.IO and room-state coordination are added.
- Offline room reservations currently have no automatic expiry. A future cleanup job must define an inactivity/retention policy before abandoned rooms are deleted.
