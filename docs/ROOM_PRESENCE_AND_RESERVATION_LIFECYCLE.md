# Private-room presence and reservation lifecycle

Status: design note; no runtime behavior is changed by this document.

## Current behavior verified in this branch

- `RoomManager.removePlayer()` treats a disconnect as temporary and preserves the player's reservation.
- `PostgresRoomStore.replacePrivateRooms()` rewrites the room directory and membership rows in one transaction protected by a PostgreSQL advisory transaction lock.
- The membership table currently stores `account_id`, `room_id`, and `joined_at`; it does not store a heartbeat or disconnect timestamp.
- The room-store contract documents a single active game-backend writer. Do not run multiple independent in-memory room managers against this replacement strategy.

## Required lifecycle states

A durable membership reservation must be distinct from live presence:

1. **connected** — authenticated socket is attached to the account and room.
2. **temporarily_disconnected** — socket was lost; reservation remains recoverable during the reconnect grace period.
3. **expired** — grace period elapsed without a valid reconnect; reservation may be released.
4. **room_closed** — host intentionally closed the room, or the room's documented empty-room policy closed it.

A socket disconnect alone must never delete the reservation.

## Safe implementation contract

- Use server time only. Never accept client-provided heartbeat timestamps.
- Associate each live connection with an authenticated account ID and a server-issued connection/session generation. A late disconnect from an older socket must not mark a newer connection offline.
- Heartbeats update presence for the authenticated account, not an arbitrary account ID supplied in the payload.
- Reconnect restores the reservation before capacity checks, so a returning member is not rejected as a new entrant.
- Expiration must be an explicit store operation, not an incidental side effect of serializing or replacing all rooms.
- Expiration must run transactionally and conditionally: release only rows whose disconnect/lease deadline is older than the server's current time and whose account has no newer active session.
- Keep room capacity, host succession, room deletion, and reservation release in the same consistency model. Do not delete the host reservation while live members remain.
- Preserve the current single-writer assumption until room state is moved to a database-coordinated or dedicated authoritative service. An advisory lock around snapshot replacement does not make multiple in-memory managers safe.

## Migration and rollout sequence

1. Add nullable server-managed presence fields in a new migration; do not reinterpret `joined_at` as last activity.
2. Add unit tests for session-generation races, reconnect-before-expiry, reconnect-after-expiry, stale heartbeat rejection, host disconnect, and room capacity.
3. Add PostgreSQL integration tests proving expiry is conditional and transactional and that rollback preserves reservations.
4. Wire authenticated heartbeat and disconnect events into the socket layer.
5. Add a bounded cleanup loop with configurable grace duration and metrics; keep cleanup disabled until the migration and integration tests pass.
6. Deploy one backend writer, migrate, enable heartbeat, observe reconnect behavior, then enable expiry.
7. Only after the single-writer constraint is deliberately removed should horizontal backend scaling be enabled.

## Acceptance criteria

- A temporary mobile network loss does not immediately free a room slot.
- A returning player reclaims their existing slot without being treated as a new member.
- A stale disconnect from an old socket cannot expire a newer connection.
- An expired reservation cannot reduce capacity while a valid active session exists.
- A cleanup failure rolls back without partially deleting memberships.
- The same account cannot hold reservations in two private rooms.
- No client can heartbeat or expire another account's reservation.

This note is a design/verification contract only. It does not claim that presence, heartbeat, cleanup, or production deployment is implemented.
