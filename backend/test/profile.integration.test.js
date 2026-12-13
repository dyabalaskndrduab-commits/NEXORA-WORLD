import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { PostgresProfileStore } from "../src/profile-store.js";

const databaseUrl = process.env.DATABASE_URL;
test("player profile edits persist across PostgreSQL pool restart", { skip: !databaseUrl }, async () => {
  const { Pool } = await import("pg");
  const accountId = crypto.randomUUID();
  const username = `profile_${accountId.slice(0, 8)}`;
  const firstPool = new Pool({ connectionString: databaseUrl });
  let secondPool;
  try {
    await firstPool.query(
      "INSERT INTO nexora_accounts (id, username, password_hash) VALUES ($1, $2, $3)",
      [accountId, username, "integration-test-hash"]
    );
    const firstStore = new PostgresProfileStore(firstPool);
    const saved = await firstStore.update(accountId, {
      displayName: "Nexora Player", bio: "Exploring the city", avatarKey: "avatar_01"
    });
    assert.equal(saved.displayName, "Nexora Player");
    assert.equal(saved.avatarKey, "avatar_01");
    await firstPool.end();
    secondPool = new Pool({ connectionString: databaseUrl });
    const restored = await new PostgresProfileStore(secondPool).getByUsername(username);
    assert.equal(restored.accountId, accountId);
    assert.equal(restored.bio, "Exploring the city");
    assert.equal(restored.displayName, "Nexora Player");
  } finally {
    await Promise.allSettled([
      firstPool.end(),
      secondPool?.query("DELETE FROM nexora_accounts WHERE id = $1", [accountId])
    ]);
    await secondPool?.end();
  }
});
