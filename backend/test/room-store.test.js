import test from "node:test";
import assert from "node:assert/strict";
import { MemoryRoomStore, PostgresRoomStore, createRoomStore } from "../src/room-store.js";

const sampleRoom = {
  id: "private-ABCD2345",
  code: "ABCD2345",
  name: "Friends",
  maxPlayers: 8,
  hostId: "8f4c4b5d-8e17-4c51-bf8b-2b5b61f41c82",
  createdAt: "2026-11-29T10:00:00.000Z",
  memberIds: ["8f4c4b5d-8e17-4c51-bf8b-2b5b61f41c82", "e18b0f58-3f29-4f83-9c7e-8c61b0a5c8e2"]
};

class FakePool {
  constructor({ failOn } = {}) {
    this.calls = [];
    this.failOn = failOn;
    this.rows = [];
  }
  async query(sql, params = []) {
    this.calls.push({ sql, params });
    if (this.failOn && sql.includes(this.failOn)) throw new Error("simulated database failure");
    if (sql.includes("SELECT r.id")) return { rows: this.rows };
    return { rows: [], rowCount: 0 };
  }
  async connect() {
    return {
      query: async (sql, params = []) => {
        this.calls.push({ sql, params });
        if (this.failOn && sql.includes(this.failOn)) throw new Error("simulated database failure");
        return { rows: [], rowCount: 0 };
      },
      release: () => { this.released = true; }
    };
  }
  async end() { this.ended = true; }
}

test("memory room store clones reservations and does not expose mutable internal arrays", async () => {
  const store = new MemoryRoomStore();
  await store.replacePrivateRooms([sampleRoom]);
  const loaded = await store.loadPrivateRooms();
  loaded[0].memberIds.pop();
  assert.equal((await store.loadPrivateRooms())[0].memberIds.length, 2);
  assert.equal(store.kind, "memory");
});

test("room store uses memory only outside production when no database is configured", async () => {
  const store = await createRoomStore({ databaseUrl: "", nodeEnv: "test" });
  assert.equal(store.kind, "memory");
  await assert.rejects(
    () => createRoomStore({ databaseUrl: "", nodeEnv: "production" }),
    /DATABASE_URL is required in production/
  );
});

test("PostgreSQL room replacement is transactional and stores membership reservations", async () => {
  const pool = new FakePool();
  const store = new PostgresRoomStore(pool);
  await store.replacePrivateRooms([sampleRoom]);
  const sql = pool.calls.map(call => call.sql);
  assert.equal(sql[0], "BEGIN");
  assert.ok(sql.some(value => value.includes("pg_advisory_xact_lock")));
  assert.ok(sql.some(value => value.includes("INSERT INTO nexora_private_rooms")));
  assert.equal(sql.some(value => value === "DELETE FROM nexora_private_room_members"), false);
  const membershipUpsert = sql.find(value => value.includes("INSERT INTO nexora_private_room_members"));
  assert.ok(membershipUpsert.includes("IS DISTINCT FROM EXCLUDED.room_id"));
  assert.ok(membershipUpsert.includes("ELSE nexora_private_room_members.joined_at"));
  assert.ok(sql.some(value => value.includes("DELETE FROM nexora_private_room_members WHERE NOT (account_id = ANY")));
  assert.equal(sql.filter(value => value.includes("INSERT INTO nexora_private_room_members")).length, 2);
  assert.equal(sql.at(-1), "COMMIT");
  assert.equal(pool.released, true);
});

test("PostgreSQL room replacement rolls back and releases its client on failure", async () => {
  const pool = new FakePool({ failOn: "INSERT INTO nexora_private_rooms" });
  const store = new PostgresRoomStore(pool);
  await assert.rejects(() => store.replacePrivateRooms([sampleRoom]), /simulated database failure/);
  assert.ok(pool.calls.some(call => call.sql === "ROLLBACK"));
  assert.equal(pool.released, true);
});

test("PostgreSQL room loader maps durable invite and member data", async () => {
  const pool = new FakePool();
  pool.rows = [{ ...sampleRoom, createdAt: new Date(sampleRoom.createdAt), memberIds: sampleRoom.memberIds }];
  const store = new PostgresRoomStore(pool);
  const [loaded] = await store.loadPrivateRooms();
  assert.equal(loaded.code, sampleRoom.code);
  assert.deepEqual(loaded.memberIds, sampleRoom.memberIds);
  assert.equal(loaded.createdAt, sampleRoom.createdAt);
});
