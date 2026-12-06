import test from "node:test";
import assert from "node:assert/strict";
import { MemoryFriendStore } from "../src/friend-store.js";

const accounts = [
  { id: "a", username: "alice" },
  { id: "b", username: "bob" },
  { id: "c", username: "carol" }
];

test("creates a pending request and exposes it only in the recipient inbox", async () => {
  const store = new MemoryFriendStore(accounts);
  const result = await store.requestFriend("a", "BOB", "request-1");
  assert.equal(result.kind, "created");
  assert.equal(result.request.status, "pending");
  assert.equal((await store.listFor("b")).incoming.length, 1);
  assert.equal((await store.listFor("a")).outgoing.length, 1);
});

test("rejects self requests and unknown usernames", async () => {
  const store = new MemoryFriendStore(accounts);
  assert.equal((await store.requestFriend("a", "alice", "x")).kind, "self");
  assert.equal((await store.requestFriend("a", "nobody", "y")).kind, "not_found");
});

test("prevents duplicate and reverse pending requests", async () => {
  const store = new MemoryFriendStore(accounts);
  assert.equal((await store.requestFriend("a", "bob", "one")).kind, "created");
  assert.equal((await store.requestFriend("a", "bob", "two")).kind, "conflict");
  assert.equal((await store.requestFriend("b", "alice", "three")).kind, "conflict");
});

test("only the recipient can accept a pending request", async () => {
  const store = new MemoryFriendStore(accounts);
  await store.requestFriend("a", "bob", "request-1");
  assert.equal(await store.respond("request-1", "a", "accepted"), null);
  const accepted = await store.respond("request-1", "b", "accepted");
  assert.equal(accepted.status, "accepted");
  assert.deepEqual((await store.listFor("a")).friends, [{ id: "b", username: "bob" }]);
  assert.deepEqual((await store.listFor("b")).friends, [{ id: "a", username: "alice" }]);
});

test("declined requests can be sent again, accepted requests cannot", async () => {
  const store = new MemoryFriendStore(accounts);
  await store.requestFriend("a", "bob", "request-1");
  await store.respond("request-1", "b", "declined");
  assert.equal((await store.requestFriend("a", "bob", "request-2")).kind, "created");
  await store.respond("request-2", "b", "accepted");
  assert.equal((await store.requestFriend("b", "alice", "request-3")).kind, "conflict");
});

test("memory friend store sees accounts registered after server startup", async () => {
  const accountStore = { kind: "memory", byUsername: new Map() };
  const store = new (await import("../src/friend-store.js")).MemoryFriendStore(accountStore);
  accountStore.byUsername.set("alice", { id: "a", username: "alice" });
  accountStore.byUsername.set("bob", { id: "b", username: "bob" });
  assert.equal((await store.requestFriend("a", "bob", "live-account")).kind, "created");
});


test("memory request list matches the PostgreSQL API response shape", async () => {
  const store = new MemoryFriendStore(accounts);
  await store.requestFriend("a", "bob", "shape-1");
  const inbox = await store.listFor("b");
  const outbox = await store.listFor("a");
  assert.deepEqual(
    { id: inbox.incoming[0].id, accountId: inbox.incoming[0].accountId, username: inbox.incoming[0].username },
    { id: "shape-1", accountId: "a", username: "alice" }
  );
  assert.deepEqual(
    { id: outbox.outgoing[0].id, accountId: outbox.outgoing[0].accountId, username: outbox.outgoing[0].username },
    { id: "shape-1", accountId: "b", username: "bob" }
  );
});
