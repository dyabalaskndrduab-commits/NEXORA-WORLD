import crypto from "node:crypto";
import express from "express";
import cors from "cors";
import http from "node:http";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { Server } from "socket.io";
import { RoomManager } from "./room-manager.js";
import { attachRoomSocket } from "./socket-rooms.js";
import { createAccountStore, DuplicateUsernameError } from "./account-store.js";
import { createRoomStore } from "./room-store.js";
import { createFriendStore } from "./friend-store.js";
import { createProfileStore } from "./profile-store.js";

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || "development-only-change-me-please-rotate-32";
if (process.env.NODE_ENV === "production" && (!process.env.JWT_SECRET || JWT_SECRET.length < 32)) {
  throw new Error("Set a strong JWT_SECRET (at least 32 characters) in production.");
}
const app = express();
const server = http.createServer(app);
const allowedOrigins = (process.env.CORS_ORIGIN || "*").split(",").map(value => value.trim()).filter(Boolean);
const origin = allowedOrigins.includes("*") ? "*" : allowedOrigins;
const io = new Server(server, { cors: { origin } });
const world = new RoomManager();
const accountStore = await createAccountStore();
let roomStore;
try {
  roomStore = await createRoomStore();
  const savedRooms = await roomStore.loadPrivateRooms();
  const restoredRooms = world.restorePrivateRooms(savedRooms);
  if (restoredRooms !== savedRooms.length) {
    throw new Error(`Refusing to start: restored ${restoredRooms} of ${savedRooms.length} persisted private rooms.`);
  }
} catch (error) {
  await Promise.allSettled([accountStore.close(), roomStore?.close?.()]);
  throw error;
}
const friendStore = createFriendStore(accountStore);
const profileStore = createProfileStore(accountStore);
const online = new Map();
const activeSockets = new Map();
const pendingDisconnects = new Map();
const requestedDisconnectGraceMs = Number(process.env.DISCONNECT_GRACE_MS ?? 45_000);
const disconnectGraceMs = Number.isFinite(requestedDisconnectGraceMs)
  ? Math.max(5_000, Math.min(120_000, requestedDisconnectGraceMs))
  : 45_000;
const authAttempts = new Map();
let roomPersistenceHealthy = true;
let roomWriteQueue = Promise.resolve();

async function persistRoomState() {
  const operation = roomWriteQueue.then(async () => {
    if (!roomPersistenceHealthy) throw new Error("Room persistence is unavailable; restart the backend after the database recovers.");
    await roomStore.replacePrivateRooms(world.listPrivateRoomsForPersistence());
  });
  roomWriteQueue = operation.catch(error => {
    if (roomPersistenceHealthy) {
      roomPersistenceHealthy = false;
      console.error("Private-room persistence failed; rejecting new game connections:", error);
      for (const connected of io.sockets.sockets.values()) connected.disconnect(true);
    }
  });
  await operation;
}

app.use(cors({ origin }));
app.use(express.json({ limit: "32kb" }));

function authRateLimit(req, res, next) {
  const key = req.ip || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  let bucket = authAttempts.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + 60_000 };
    authAttempts.set(key, bucket);
  }
  if (bucket.count >= 10) {
    res.set("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
    return res.status(429).json({ error: "Too many authentication attempts. Try again in one minute." });
  }
  bucket.count += 1;
  next();
}

function requireAuth(req, res, next) {
  const header = String(req.headers.authorization || "");
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return res.status(401).json({ error: "Authentication required." });
  try {
    const user = jwt.verify(match[1], JWT_SECRET);
    if (!user?.sub || !user?.username) return res.status(401).json({ error: "Invalid account identity." });
    req.user = user;
    return next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token." });
  }
}

const issueToken = user => jwt.sign(
  { sub: user.id, username: user.username }, JWT_SECRET, { expiresIn: "7d" }
);
app.get("/health", (_req, res) => {
  const healthy = roomPersistenceHealthy;
  return res.status(healthy ? 200 : 503).json({
    ok: healthy, service: "nexora-world", online: world.players.size,
    activeRooms: world.rooms.size, privateRoomCount: world.listPrivateRoomsForPersistence().length,
    accountStorage: accountStore.kind, roomStorage: roomStore.kind, friendStorage: friendStore.kind
  });
});

app.post("/api/auth/register", authRateLimit, async (req, res) => {
  const username = String(req.body?.username || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const bytes = Buffer.byteLength(password, "utf8");
  if (!/^[a-z0-9_]{3,20}$/.test(username) || bytes < 8 || bytes > 72) {
    return res.status(400).json({ error: "Username must be 3-20 letters/numbers/underscores and password 8-72 bytes." });
  }
  try {
    if (await accountStore.findByUsername(username)) {
      return res.status(409).json({ error: "Username already exists." });
    }
    const user = {
      id: crypto.randomUUID(), username,
      passwordHash: await bcrypt.hash(password, 12)
    };
    const created = await accountStore.create(user);
    return res.status(201).json({
      token: issueToken(created), user: { id: created.id, username: created.username }
    });
  } catch (error) {
    if (error instanceof DuplicateUsernameError || error?.code === "USERNAME_TAKEN") {
      return res.status(409).json({ error: "Username already exists." });
    }
    console.error("Account registration failed:", error);
    return res.status(503).json({ error: "Account service is temporarily unavailable." });
  }
});
app.post("/api/auth/login", authRateLimit, async (req, res) => {
  const username = String(req.body?.username || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  try {
    const user = await accountStore.findByUsername(username);
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ error: "Invalid username or password." });
    }
    return res.json({
      token: issueToken(user), user: { id: user.id, username: user.username }
    });
  } catch (error) {
    console.error("Account login failed:", error);
    return res.status(503).json({ error: "Account service is temporarily unavailable." });
  }
});

app.get("/api/profile/me", requireAuth, async (req, res) => {
  try {
    return res.json({ profile: await profileStore.getByAccountId(String(req.user.sub)) });
  } catch (error) {
    console.error("Own profile lookup failed:", error);
    return res.status(503).json({ error: "Profile service is temporarily unavailable." });
  }
});

app.get("/api/profiles/:username", requireAuth, async (req, res) => {
  const username = String(req.params.username || "").trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(username)) return res.status(400).json({ error: "Invalid username." });
  try {
    const profile = await profileStore.getByUsername(username);
    if (!profile) return res.status(404).json({ error: "Player not found." });
    return res.json({ profile });
  } catch (error) {
    console.error("Public profile lookup failed:", error);
    return res.status(503).json({ error: "Profile service is temporarily unavailable." });
  }
});

app.patch("/api/profile/me", requireAuth, async (req, res) => {
  const body = req.body || {};
  const allowed = new Set(["displayName", "bio", "avatarKey"]);
  if (Object.keys(body).some(key => !allowed.has(key)) || Object.keys(body).length === 0) {
    return res.status(400).json({ error: "Only displayName, bio and avatarKey can be updated." });
  }
  const patch = {};
  if (Object.hasOwn(body, "displayName")) {
    if (typeof body.displayName !== "string" || body.displayName.trim().length < 2 || body.displayName.trim().length > 24) {
      return res.status(400).json({ error: "Display name must contain 2-24 characters." });
    }
    patch.displayName = body.displayName.trim();
  }
  if (Object.hasOwn(body, "bio")) {
    if (typeof body.bio !== "string" || body.bio.length > 160) {
      return res.status(400).json({ error: "Bio must be text up to 160 characters." });
    }
    patch.bio = body.bio.trim();
  }
  if (Object.hasOwn(body, "avatarKey")) {
    if (body.avatarKey !== null && (typeof body.avatarKey !== "string" || !/^[a-z0-9_-]{1,48}$/i.test(body.avatarKey))) {
      return res.status(400).json({ error: "Invalid avatar key." });
    }
    patch.avatarKey = body.avatarKey;
  }
  try {
    return res.json({ profile: await profileStore.update(String(req.user.sub), patch) });
  } catch (error) {
    console.error("Profile update failed:", error);
    return res.status(503).json({ error: "Profile service is temporarily unavailable." });
  }
});

app.get("/api/friends", requireAuth, async (req, res) => {
  try {
    return res.json(await friendStore.listFor(String(req.user.sub)));
  } catch (error) {
    console.error("Friend list failed:", error);
    return res.status(503).json({ error: "Friend service is temporarily unavailable." });
  }
});

app.post("/api/friends/requests", requireAuth, async (req, res) => {
  const username = String(req.body?.username || "").trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    return res.status(400).json({ error: "Enter a valid username." });
  }
  try {
    const result = await friendStore.requestFriend(String(req.user.sub), username, crypto.randomUUID());
    if (result.kind === "not_found") return res.status(404).json({ error: "Player not found." });
    if (result.kind === "self") return res.status(400).json({ error: "You cannot add yourself." });
    if (result.kind === "conflict") return res.status(409).json({ error: "A pending request or friendship already exists." });
    return res.status(201).json({ request: result.request });
  } catch (error) {
    console.error("Friend request failed:", error);
    return res.status(503).json({ error: "Friend service is temporarily unavailable." });
  }
});

app.post("/api/friends/requests/:id/respond", requireAuth, async (req, res) => {
  const requestId = String(req.params.id || "");
  const action = String(req.body?.action || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    return res.status(400).json({ error: "Invalid request id." });
  }
  if (!["accepted", "declined"].includes(action)) {
    return res.status(400).json({ error: "Action must be accepted or declined." });
  }
  try {
    const request = await friendStore.respond(requestId, String(req.user.sub), action);
    if (!request) return res.status(404).json({ error: "Pending request not found." });
    return res.json({ request });
  } catch (error) {
    console.error("Friend request response failed:", error);
    return res.status(503).json({ error: "Friend service is temporarily unavailable." });
  }
});

io.use((socket, next) => {
  if (!roomPersistenceHealthy) return next(new Error("Room service temporarily unavailable"));
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error("Authentication required"));
    socket.user = jwt.verify(token, JWT_SECRET);
    if (!socket.user?.sub || !socket.user?.username) return next(new Error("Invalid account identity"));
    next();
  } catch { next(new Error("Invalid or expired token")); }
});
io.on("connection", socket => {
  const player = world.joinWorld(String(socket.user.sub), socket.user.username);
  attachRoomSocket({ io, socket, world, player, activeSockets, online, pendingDisconnects, disconnectGraceMs, persistRooms: persistRoomState });
});
server.listen(PORT, "0.0.0.0", () => {
  console.log(`NEXORA backend listening on ${PORT} (account storage: ${accountStore.kind}, friends: ${friendStore.kind})`);
});
async function shutdown(signal) {
  console.log(`Received ${signal}; closing NEXORA backend.`);
  io.close();
  await Promise.allSettled([accountStore.close(), roomStore.close()]);
  process.exit(0);
}
process.once("SIGINT", () => { void shutdown("SIGINT"); });
process.once("SIGTERM", () => { void shutdown("SIGTERM"); });
