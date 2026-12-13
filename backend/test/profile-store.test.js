import test from "node:test";
import assert from "node:assert/strict";
import { MemoryAccountStore } from "../src/account-store.js";
import { createProfileStore, PostgresProfileStore } from "../src/profile-store.js";

const user = { id: "d2b3f9b8-3f9f-4d3c-ae8a-8a9a9db6b201", username: "player_1", passwordHash: "hash" };

test("memory profile defaults to account username and persists editable public fields", async () => {
  const accounts = new MemoryAccountStore();
  await accounts.create(user);
  const profiles = createProfileStore(accounts);
  const initial = await profiles.getByUsername("PLAYER_1");
  assert.equal(initial.displayName, "player_1");
  assert.equal(initial.bio, "");
  const updated = await profiles.update(user.id, { displayName: "Player One", bio: "Hello", avatarKey: "avatar_01" });
  assert.equal(updated.displayName, "Player One");
  assert.equal(updated.bio, "Hello");
  assert.equal(updated.avatarKey, "avatar_01");
  assert.equal((await profiles.getByAccountId(user.id)).displayName, "Player One");
});

test("memory profile does not expose a missing account", async () => {
  const profiles = createProfileStore(new MemoryAccountStore());
  assert.equal(await profiles.getByAccountId(user.id), null);
  assert.equal(await profiles.getByUsername("missing"), null);
});

test("PostgreSQL profile store uses parameterized account and username lookups", async () => {
  const calls = [];
  const pool = { async query(sql, params) { calls.push({ sql, params }); return { rows: [] }; } };
  const store = new PostgresProfileStore(pool);
  assert.equal(await store.getByUsername("PLAYER_1"), null);
  assert.deepEqual(calls[0].params, ["player_1"]);
  assert.match(calls[0].sql, /LEFT JOIN nexora_player_profiles/);
  assert.equal(await store.getByAccountId(user.id), null);
  assert.deepEqual(calls[1].params, [user.id]);
});
