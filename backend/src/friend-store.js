export class FriendRequestConflictError extends Error {
  constructor() {
    super("A pending request or friendship already exists for this player pair.");
    this.name = "FriendRequestConflictError";
    this.code = "FRIEND_REQUEST_CONFLICT";
  }
}

export class MemoryFriendStore {
  constructor(accounts = []) {
    this.kind = "memory";
    this.accountStore = accounts?.byUsername instanceof Map ? accounts : null;
    this.accounts = this.accountStore
      ? this.accountStore.byUsername
      : new Map(accounts.map(account => [String(account.username).toLowerCase(), account]));
    this.requests = new Map();
  }

  async requestFriend(requesterId, username, id) {
    const target = [...this.accounts.values()].find(account =>
      String(account.username).toLowerCase() === String(username).toLowerCase()
    );
    if (!target) return { kind: "not_found" };
    if (String(target.id) === String(requesterId)) return { kind: "self" };
    const existing = [...this.requests.values()].find(request =>
      [request.requesterId, request.addresseeId].includes(String(requesterId)) &&
      [request.requesterId, request.addresseeId].includes(String(target.id)) &&
      ["pending", "accepted"].includes(request.status)
    );
    if (existing) return { kind: "conflict", request: { ...existing } };
    const request = {
      id: String(id), requesterId: String(requesterId), addresseeId: String(target.id),
      requesterUsername: this.usernameFor(requesterId), addresseeUsername: target.username,
      status: "pending", createdAt: new Date().toISOString()
    };
    this.requests.set(request.id, request);
    return { kind: "created", request: { ...request } };
  }

  async respond(requestId, addresseeId, action) {
    const request = this.requests.get(String(requestId));
    if (!request || request.addresseeId !== String(addresseeId) || request.status !== "pending") return null;
    request.status = action;
    request.respondedAt = new Date().toISOString();
    return { ...request };
  }

  async listFor(accountId) {
    const id = String(accountId);
    const accepted = [];
    const incoming = [];
    const outgoing = [];
    for (const request of this.requests.values()) {
      if (request.status === "accepted" && [request.requesterId, request.addresseeId].includes(id)) {
        const friendId = request.requesterId === id ? request.addresseeId : request.requesterId;
        accepted.push({ id: friendId, username: this.usernameFor(friendId) });
      } else if (request.status === "pending" && request.addresseeId === id) {
        incoming.push({
          id: request.id, accountId: request.requesterId,
          username: request.requesterUsername, createdAt: request.createdAt
        });
      } else if (request.status === "pending" && request.requesterId === id) {
        outgoing.push({
          id: request.id, accountId: request.addresseeId,
          username: request.addresseeUsername, createdAt: request.createdAt
        });
      }
    }
    return { friends: accepted, incoming, outgoing };
  }

  usernameFor(id) {
    for (const account of this.accounts.values()) if (String(account.id) === String(id)) return account.username;
    return null;
  }
}

export class PostgresFriendStore {
  constructor(pool) {
    if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL-compatible pool is required.");
    this.pool = pool;
    this.kind = "postgres";
  }

  async requestFriend(requesterId, username, id) {
    const targetResult = await this.pool.query(
      "SELECT id, username FROM nexora_accounts WHERE username = $1 LIMIT 1",
      [String(username).toLowerCase()]
    );
    const target = targetResult.rows[0];
    if (!target) return { kind: "not_found" };
    if (String(target.id) === String(requesterId)) return { kind: "self" };
    try {
      const inserted = await this.pool.query(
        `INSERT INTO nexora_friend_requests (id, requester_id, addressee_id)
         VALUES ($1, $2, $3)
         RETURNING id, requester_id AS "requesterId", addressee_id AS "addresseeId",
                   status, created_at AS "createdAt"`,
        [String(id), String(requesterId), String(target.id)]
      );
      return { kind: "created", request: inserted.rows[0] };
    } catch (error) {
      if (error?.code === "23505") return { kind: "conflict" };
      throw error;
    }
  }

  async respond(requestId, addresseeId, action) {
    const result = await this.pool.query(
      `UPDATE nexora_friend_requests
       SET status = $3, responded_at = NOW()
       WHERE id = $1 AND addressee_id = $2 AND status = 'pending'
       RETURNING id, requester_id AS "requesterId", addressee_id AS "addresseeId",
                 status, created_at AS "createdAt", responded_at AS "respondedAt"`,
      [String(requestId), String(addresseeId), action]
    );
    return result.rows[0] ?? null;
  }

  async listFor(accountId) {
    const [friends, incoming, outgoing] = await Promise.all([
      this.pool.query(
        `SELECT a.id, a.username
         FROM nexora_friend_requests f
         JOIN nexora_accounts a ON a.id = CASE
           WHEN f.requester_id = $1 THEN f.addressee_id ELSE f.requester_id END
         WHERE (f.requester_id = $1 OR f.addressee_id = $1) AND f.status = 'accepted'
         ORDER BY a.username ASC`,
        [String(accountId)]
      ),
      this.pool.query(
        `SELECT f.id, f.requester_id AS "accountId", a.username, f.created_at AS "createdAt"
         FROM nexora_friend_requests f JOIN nexora_accounts a ON a.id = f.requester_id
         WHERE f.addressee_id = $1 AND f.status = 'pending'
         ORDER BY f.created_at DESC`,
        [String(accountId)]
      ),
      this.pool.query(
        `SELECT f.id, f.addressee_id AS "accountId", a.username, f.created_at AS "createdAt"
         FROM nexora_friend_requests f JOIN nexora_accounts a ON a.id = f.addressee_id
         WHERE f.requester_id = $1 AND f.status = 'pending'
         ORDER BY f.created_at DESC`,
        [String(accountId)]
      )
    ]);
    return { friends: friends.rows, incoming: incoming.rows, outgoing: outgoing.rows };
  }
}

export function createFriendStore(accountStore) {
  if (accountStore?.kind === "postgres" && accountStore.pool) {
    return new PostgresFriendStore(accountStore.pool);
  }
  if (accountStore?.kind === "memory") {
    return new MemoryFriendStore(accountStore);
  }
  throw new Error("Friend storage requires the configured account store.");
}
