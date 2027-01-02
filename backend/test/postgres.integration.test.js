import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
const databaseUrl = process.env.DATABASE_URL;
test("PostgreSQL accounts and private-room reservations survive a backend process restart", { skip: !databaseUrl }, async () => {
  const username = `nexora_${randomBytes(5).toString("hex")}`;
  const password = "nexora-test-password-2026";
  const jwtSecret = "ci-only-secret-with-more-than-thirty-two-characters";
  const inviteCode = `ROOM${randomBytes(2).toString("hex").toUpperCase()}`;
  const roomId = `private-${inviteCode}`;
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let child;
  async function startServer() {
    child = spawn(process.execPath, ["src/server.js"], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: {
        ...process.env, NODE_ENV: "test", DATABASE_URL: databaseUrl,
        DATABASE_SSL: process.env.DATABASE_SSL || "disable",
        JWT_SECRET: jwtSecret, PORT: String(port), CORS_ORIGIN: "http://localhost"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { output += chunk; });
    await waitForHealth(baseUrl, () => output);
  }
  async function stopServer() {
    if (!child || child.exitCode !== null) return;
    const current = child;
    current.kill("SIGTERM");
    let timeout;
    try {
      await Promise.race([
        once(current, "exit"),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error("Backend did not stop cleanly")), 5000);
          timeout.unref();
        })
      ]);
    } finally { clearTimeout(timeout); }
    child = null;
  }
  try {
    await startServer();
    const health = await fetch(`${baseUrl}/health`).then(response => response.json());
    assert.equal(health.accountStorage, "postgres");
    assert.equal(health.roomStorage, "postgres");
    assert.equal(health.privateRoomCount, 0);
    const registration = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password })
    });
    assert.equal(registration.status, 201);
    const registered = await registration.json();
    assert.ok(registered.user.id);

    const { createRoomStore } = await import("../src/room-store.js");
    const roomStore = await createRoomStore();
    await roomStore.replacePrivateRooms([{
      id: roomId, code: inviteCode, name: "Restart test room", maxPlayers: 4,
      hostId: registered.user.id, createdAt: new Date().toISOString(),
      memberIds: [registered.user.id]
    }]);

    // Verify a normal save does not reset the reservation's original joined_at.
    const reservationTimestamp = new Date("2020-01-02T03:04:05.000Z");
    await roomStore.pool.query(
      "UPDATE nexora_private_room_members SET joined_at = $1 WHERE account_id = $2",
      [reservationTimestamp, registered.user.id]
    );
    await roomStore.replacePrivateRooms([{
      id: roomId, code: inviteCode, name: "Restart test room", maxPlayers: 4,
      hostId: registered.user.id, createdAt: new Date().toISOString(),
      memberIds: [registered.user.id]
    }]);
    const preserved = await roomStore.pool.query(
      "SELECT joined_at FROM nexora_private_room_members WHERE account_id = $1",
      [registered.user.id]
    );
    assert.equal(new Date(preserved.rows[0].joined_at).toISOString(), reservationTimestamp.toISOString());

    // Moving the account to another room must start a new reservation timestamp.
    const secondInviteCode = `NEXT${randomBytes(2).toString("hex").toUpperCase()}`;
    const secondRoomId = `private-${secondInviteCode}`;
    await roomStore.replacePrivateRooms([
      {
        id: roomId, code: inviteCode, name: "Restart test room", maxPlayers: 4,
        hostId: registered.user.id, createdAt: new Date().toISOString(), memberIds: []
      },
      {
        id: secondRoomId, code: secondInviteCode, name: "Moved reservation", maxPlayers: 4,
        hostId: registered.user.id, createdAt: new Date().toISOString(),
        memberIds: [registered.user.id]
      }
    ]);
    const moved = await roomStore.pool.query(
      "SELECT room_id, joined_at FROM nexora_private_room_members WHERE account_id = $1",
      [registered.user.id]
    );
    assert.equal(moved.rows[0].room_id, secondRoomId);
    assert.ok(new Date(moved.rows[0].joined_at).getTime() > reservationTimestamp.getTime());
    await roomStore.close();

    await stopServer();
    await startServer();
    const restartedHealth = await fetch(`${baseUrl}/health`).then(response => response.json());
    assert.equal(restartedHealth.privateRoomCount, 1);
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password })
    });
    assert.equal(login.status, 200);
    const loggedIn = await login.json();
    assert.equal(loggedIn.user.id, registered.user.id);
    const restoredRoomStore = await createRoomStore();
    const [restoredRoom] = await restoredRoomStore.loadPrivateRooms();
    assert.equal(restoredRoom.id, roomId);
    assert.deepEqual(restoredRoom.memberIds, [registered.user.id]);
    await restoredRoomStore.replacePrivateRooms([]);
    await restoredRoomStore.close();
    const duplicate = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password })
    });
    assert.equal(duplicate.status, 409);
  } finally {
    await stopServer();
    const { Pool } = await import("pg");
    const pool = new Pool({
      connectionString: databaseUrl,
      ...(process.env.DATABASE_SSL === "require" ? { ssl: { rejectUnauthorized: true } } : {})
    });
    try {
      await pool.query("DELETE FROM nexora_private_rooms WHERE id = $1", [roomId]);
      await pool.query("DELETE FROM nexora_accounts WHERE username = $1", [username]);
    } catch (error) {
      if (error?.code !== "42P01") throw error;
    } finally {
      await pool.end();
    }
  }
});
async function getFreePort() {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  return port;
}
async function waitForHealth(url, readOutput) {
  const deadline = Date.now() + 10_000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) return;
    } catch (error) { lastError = error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Backend did not become healthy. ${readOutput()} ${lastError?.message || ""}`);
}
