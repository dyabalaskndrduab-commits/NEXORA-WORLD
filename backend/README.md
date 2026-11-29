# NEXORA backend — authenticated social rooms

## Run locally (development)

1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Set `JWT_SECRET` to a random secret of at least 32 characters.
4. Run `npm test` to execute the backend tests.
5. Run `npm start` to start the HTTP and Socket.IO server.

Without `DATABASE_URL`, local development uses in-memory account and room stores. Data created in this mode disappears when the process restarts. This mode is intentionally unavailable in production.

Health endpoint: `GET /health`. It reports account storage, room storage, and the number of persisted private-room reservations. A room-persistence write failure changes health to HTTP 503 and rejects new game connections until the backend is restarted after the database recovers.

## PostgreSQL setup

The production backend requires PostgreSQL and never silently falls back to memory storage.

1. Create a database and a least-privilege application user.
2. Configure `DATABASE_URL` as a secret in the hosting provider.
3. In production, set `DATABASE_SSL=require` so the connection uses TLS. Keep certificate verification enabled; only use `DATABASE_SSL_REJECT_UNAUTHORIZED=false` as a temporary provider-specific workaround.
4. Set `JWT_SECRET` to a cryptographically random value of at least 32 characters.
5. Set `NODE_ENV=production`, `CORS_ORIGIN` to the exact allowed web origin(s), and `PORT` if required by the host.
6. Optionally set `DISCONNECT_GRACE_MS` (default 45000; clamped to 5000–120000) to control mobile reconnect grace.
7. Run the versioned schema migrations: `npm run migrate`. The runner applies every pending `NNN_*.sql` file in order.
8. Start the service: `npm start`.

The migrations create `nexora_accounts`, `nexora_private_rooms`, and `nexora_private_room_members`. The room tables persist invite codes, room settings, host account IDs, and account reservations. Passwords are hashed with bcrypt before they reach the database. SQL values are passed as parameters, not interpolated into query strings.

A production start fails fast if `DATABASE_URL`, TLS configuration, or the migrated account/room tables are missing. Never commit `.env` files or database credentials. Use `.env.example` only as a variable-name template.

## Authentication endpoints

- `POST /api/auth/register` with JSON `{"username":"player_1","password":"a-long-password"}`
- `POST /api/auth/login` with the same fields

Socket.IO events require a JWT in `handshake.auth.token`.

## Room events

- client -> server: `room:create` with `{ "name": "Friends", "maxPlayers": 8 }`
- client -> server: `room:join` with `{ "code": "ABCD2345" }`
- client -> server: `room:leave`
- client -> server: `rooms:list`
- server -> client: `room:created`, `room:joined`, `room:state`, `room:closed`, `room:host_changed`, `rooms:list`

Private rooms have cryptographically random invite codes and a capacity of 2–12 players. The public room directory never returns private rooms or invite codes. Offline account reservations count toward room capacity. When the same account reconnects after a backend restart, it is placed back into its reserved room. A deliberate `room:leave` releases the reservation; a room and its code are removed only after all reservations are released. A disconnect grace period of 45 seconds still protects short mobile network handoffs.

## Movement and chat

- `player:move` accepts normalized coordinates in the 0..1 range. The server rejects non-finite, out-of-world, and implausibly fast movement. Rejected movement emits `player:corrected` with the authoritative position.
- `chat:message` is delivered only to the sender's current room and is rate-limited per socket. Chat history is not persisted.

## Verification

Run `npm test`, then check `src/server.js`, `src/account-store.js`, `src/room-store.js`, and `src/migrate.js` with `node --check`. CI starts PostgreSQL 16, applies all pending migrations before unit tests, then runs an integration test that registers an account, persists a private room and invite code, restarts the backend process, and verifies that the account and room reservation are restored.

## Important limitations

Online player presence, current coordinates, pending reconnect timers, and chat history remain ephemeral. The backend currently uses a single active room-state writer; do not run multiple backend replicas until shared Socket.IO coordination and distributed room-state concurrency control are implemented. Offline room reservations have no automatic expiry yet. Before public launch, add a retention policy, persistent profile/progression data, moderation/reporting, monitoring, backups, and a production security review.
