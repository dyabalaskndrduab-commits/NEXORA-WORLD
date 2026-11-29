## 0.5.3 — persistent private rooms

- Add PostgreSQL storage for private-room definitions, invite codes, host account IDs, and durable account membership reservations.
- Restore private rooms before accepting new Socket.IO connections; returning accounts automatically re-enter their reserved room.
- Count offline reservations toward room capacity so server restarts do not allow overbooking.
- Treat an intentional `room:leave` as reservation release; disconnect expiry preserves the reservation while transferring active host ownership when another member is online.
- Apply versioned migrations in sorted order and fail production startup if the private-room schema is missing.
- Serialize room-state writes; if a database write fails, mark health as 503 and disconnect/reject game sockets rather than continuing with non-durable room state.
- Add room-store unit tests and extend PostgreSQL integration coverage to verify private-room reservations load after a backend process restart.
- Android remains at 0.5.0; this backend-only milestone does not require a new APK.

# Changelog

## 0.5.1 — PostgreSQL account persistence

- Added an account-store abstraction with an in-memory development adapter and a PostgreSQL production adapter.
- Added a transactional, versioned SQL migration for durable accounts.
- Production now refuses to start without `DATABASE_URL`, PostgreSQL TLS configuration, and the migrated account table.
- Registration and login now use the account-store adapter; PostgreSQL unique constraints handle concurrent duplicate registrations.
- Added account-store tests and a PostgreSQL integration test that verifies login after a backend process restart.
- CI now starts PostgreSQL, installs backend dependencies, runs the migration and persistence integration test before the Android build.
- Active players, rooms, and chat remain ephemeral; this release does not claim to persist them.

## 0.5.2 — mobile reconnect grace for social rooms

- Keep an authenticated player's room membership for 45 seconds after a transient Socket.IO disconnect (configurable with `DISCONNECT_GRACE_MS`, clamped to 5–120 seconds).
- Cancel pending removal when the same stable account reconnects, preserving its room and host ownership through brief mobile network handoffs.
- Ignore disconnect events from replaced sockets so an old connection cannot remove the active replacement.
- After grace expiry, run the existing departure path so host transfer, empty-room closure, and room broadcasts remain consistent.
- Add deterministic socket tests for grace expiry, successful reconnect, and stale socket replacement.
- This is process-local protection only; room membership and pending timers do not survive a backend restart. Android remains at 0.5.0 because no Android client code changed.
