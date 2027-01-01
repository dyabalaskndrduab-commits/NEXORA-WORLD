function cloneRoom(room) {
  return {
    id: String(room.id),
    code: String(room.code),
    name: String(room.name),
    maxPlayers: Number(room.maxPlayers),
    hostId: String(room.hostId),
    createdAt: room.createdAt instanceof Date ? room.createdAt.toISOString() : new Date(room.createdAt).toISOString(),
    memberIds: [...new Set((room.memberIds || []).map(value => String(value)))]
  };
}

export class MemoryRoomStore {
  constructor() {
    this.kind = "memory";
    this.rooms = [];
  }

  async ping() { return true; }

  async loadPrivateRooms() {
    return this.rooms.map(cloneRoom);
  }

  async replacePrivateRooms(rooms) {
    this.rooms = rooms.map(cloneRoom);
    return this.rooms.length;
  }

  async close() {}
}

export class PostgresRoomStore {
  constructor(pool) {
    if (!pool || typeof pool.connect !== "function") {
      throw new TypeError("A PostgreSQL-compatible pool is required.");
    }
    this.pool = pool;
    this.kind = "postgres";
  }

  async ping() {
    await this.pool.query("SELECT 1");
    await this.pool.query("SELECT id FROM nexora_private_rooms LIMIT 0");
    await this.pool.query("SELECT account_id FROM nexora_private_room_members LIMIT 0");
    return true;
  }

  async loadPrivateRooms() {
    const result = await this.pool.query(
      `SELECT r.id, r.invite_code AS code, r.name, r.max_players AS "maxPlayers",
              r.host_account_id AS "hostId", r.created_at AS "createdAt",
              COALESCE(array_agg(m.account_id) FILTER (WHERE m.account_id IS NOT NULL), ARRAY[]::uuid[]) AS "memberIds"
       FROM nexora_private_rooms r
       LEFT JOIN nexora_private_room_members m ON m.room_id = r.id
       GROUP BY r.id
       ORDER BY r.created_at ASC`
    );
    return result.rows.map(cloneRoom);
  }

  /**
   * Atomically replace the private-room directory and its durable membership reservations.
   * This is intentionally a single-writer operation: run one active game backend instance.
   */
  async replacePrivateRooms(rooms) {
    const normalized = rooms.map(cloneRoom);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [1313165392]);
      const roomIds = normalized.map(room => room.id);
      if (roomIds.length) {
        await client.query(
          "DELETE FROM nexora_private_rooms WHERE NOT (id = ANY($1::varchar[]))",
          [roomIds]
        );
      } else {
        await client.query("DELETE FROM nexora_private_rooms");
      }

      for (const room of normalized) {
        await client.query(
          `INSERT INTO nexora_private_rooms
             (id, invite_code, name, max_players, host_account_id, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, NOW())
           ON CONFLICT (id) DO UPDATE SET
             invite_code = EXCLUDED.invite_code,
             name = EXCLUDED.name,
             max_players = EXCLUDED.max_players,
             host_account_id = EXCLUDED.host_account_id,
             updated_at = NOW()`,
          [room.id, room.code, room.name, room.maxPlayers, room.hostId, room.createdAt]
        );
        for (const accountId of room.memberIds) {
          await client.query(
            `INSERT INTO nexora_private_room_members (account_id, room_id)
             VALUES ($1, $2)
             ON CONFLICT (account_id) DO UPDATE SET
               room_id = EXCLUDED.room_id,
               joined_at = CASE
                 WHEN nexora_private_room_members.room_id IS DISTINCT FROM EXCLUDED.room_id THEN NOW()
                 ELSE nexora_private_room_members.joined_at
               END`,
            [accountId, room.id]
          );
        }
      }

      const accountIds = [...new Set(normalized.flatMap(room => room.memberIds))];
      if (accountIds.length) {
        await client.query(
          "DELETE FROM nexora_private_room_members WHERE NOT (account_id = ANY($1::uuid[]))",
          [accountIds]
        );
      } else {
        await client.query("DELETE FROM nexora_private_room_members");
      }

      await client.query("COMMIT");
      return normalized.length;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async close() { await this.pool.end(); }
}

export async function createRoomStore({
  databaseUrl = process.env.DATABASE_URL,
  nodeEnv = process.env.NODE_ENV,
  databaseSsl = process.env.DATABASE_SSL,
  databaseSslRejectUnauthorized = process.env.DATABASE_SSL_REJECT_UNAUTHORIZED
} = {}) {
  if (!databaseUrl) {
    if (nodeEnv === "production") {
      throw new Error("DATABASE_URL is required in production; refusing to start with volatile room storage.");
    }
    return new MemoryRoomStore();
  }
  if (nodeEnv === "production" && databaseSsl !== "require") {
    throw new Error("Set DATABASE_SSL=require in production so PostgreSQL room storage uses TLS.");
  }
  const { Pool } = await import("pg");
  const pool = new Pool({
    connectionString: databaseUrl,
    ...(databaseSsl === "require" ? {
      ssl: { rejectUnauthorized: databaseSslRejectUnauthorized !== "false" }
    } : {})
  });
  const store = new PostgresRoomStore(pool);
  try {
    await store.ping();
  } catch (error) {
    await store.close().catch(() => {});
    if (error?.code === "42P01") {
      throw new Error("PostgreSQL is reachable but private-room tables are missing. Run npm run migrate before starting the server.");
    }
    throw error;
  }
  return store;
}
