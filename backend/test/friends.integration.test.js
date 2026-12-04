import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { PostgresFriendStore } from "../src/friend-store.js";

const databaseUrl = process.env.DATABASE_URL;
test("friend requests survive a PostgreSQL pool restart", { skip: !databaseUrl }, async () => {
  const { Pool } = await import("pg");
  const requesterId = crypto.randomUUID();
  const addresseeId = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  const firstPool = new Pool({ connectionString: databaseUrl });
  let secondPool;
  try {
    await firstPool.query(
      "INSERT INTO nexora_accounts (id, username, password_hash) VALUES ($1, $2, $3), ($4, $5, $6)",
      [requesterId, `friend_a_${requesterId.slice(0, 8)}`, "test-hash",
       addresseeId, `friend_b_${addresseeId.slice(0, 8)}`, "test-hash"]
    );
    const firstStore = new PostgresFriendStore(firstPool);
    const targetUsername = `friend_b_${addresseeId.slice(0, 8)}`;
    const created = await firstStore.requestFriend(requesterId, targetUsername, requestId);
    assert.equal(created.kind, "created");
    assert.equal((await firstStore.requestFriend(addresseeId, `friend_a_${requesterId.slice(0, 8)}`, crypto.randomUUID())).kind, "conflict");
    const accepted = await firstStore.respond(requestId, addresseeId, "accepted");
    assert.equal(accepted.status, "accepted");
    await firstPool.end();
    secondPool = new Pool({ connectionString: databaseUrl });
    const secondStore = new PostgresFriendStore(secondPool);
    const requesterFriends = await secondStore.listFor(requesterId);
    const addresseeFriends = await secondStore.listFor(addresseeId);
    assert.equal(requesterFriends.friends[0]?.id, addresseeId);
    assert.equal(addresseeFriends.friends[0]?.id, requesterId);
  } finally {
    await Promise.allSettled([
      firstPool.end(),
      secondPool?.query("DELETE FROM nexora_accounts WHERE id = ANY($1::uuid[])", [[requesterId, addresseeId]])
    ]);
    await secondPool?.end();
  }
});
