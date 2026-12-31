import test from "node:test";
import assert from "node:assert/strict";
import { RoomManager } from "../src/room-manager.js";
import { attachRoomSocket } from "../src/socket-rooms.js";

class Socket {
  constructor(id) { this.id=id; this.data={}; this.handlers={}; this.sent=[]; this.broadcasts=[]; }
  on(name, fn) { this.handlers[name]=fn; }
  emit(name, data) { this.sent.push({name,data}); }
  trigger(name, data) { return this.handlers[name]?.(data); }
  join() {}
  leave() {}
  to(room) { return { emit:(name,data)=>this.broadcasts.push({room,name,data}) }; }
  disconnect() { this.trigger("disconnect"); }
  last(name) { return this.sent.filter(x=>x.name===name).at(-1)?.data; }
}
class IO {
  constructor() { this.broadcasts=[]; this.sockets={sockets:new Map()}; }
  to(room) { return {emit:(name,data)=>this.broadcasts.push({room,name,data})}; }
}
function fixture() {
  let i=0, timerId=0; const codes=["NEXORA7"];
  const world=new RoomManager({codeGenerator:()=>codes[i++]||"NEXT2233"});
  const io=new IO(), activeSockets=new Map(), online=new Map(), pendingDisconnects=new Map();
  let persistCount=0;
  const timers=new Map();
  const scheduleTimeout=(callback,delay)=>{
    const timer={id:++timerId,callback,delay,unref(){}};
    timers.set(timer.id,timer);
    return timer;
  };
  const cancelTimeout=timer=>timers.delete(timer.id);
  const connect=(playerId,socketId=playerId)=>{
    const socket=new Socket(socketId);
    io.sockets.sockets.set(socketId,socket);
    const player=world.joinWorld(playerId,playerId);
    attachRoomSocket({io,socket,world,player,activeSockets,online,pendingDisconnects,
      disconnectGraceMs:45_000,scheduleTimeout,cancelTimeout,
      persistRooms:async()=>{persistCount+=1;}});
    return socket;
  };
  const expireDisconnect=async playerId=>{
    const timer=pendingDisconnects.get(playerId);
    assert.ok(timer,`expected pending disconnect for ${playerId}`);
    timers.delete(timer.id);
    return await timer.callback();
  };
  return {world,io,connect,pendingDisconnects,timers,expireDisconnect,get persistCount(){return persistCount;}};
}

test("socket create/join events enforce invite-code membership",async()=>{
  const {world,connect}=fixture(), host=connect("host"), guest=connect("guest");
  await host.trigger("room:create",{}); const room=host.last("room:created");
  await guest.trigger("room:join",{code:room.code.toLowerCase()});
  assert.equal(guest.last("room:joined").id,room.id);
  assert.equal(world.getRoomSummary(room.id).playerCount,2);
});

test("socket chat is scoped to the current private room",async()=>{
  const {io,connect}=fixture(), host=connect("host"), guest=connect("guest");
  await host.trigger("room:create",{}); const room=host.last("room:created");
  await guest.trigger("room:join",{code:room.code}); io.broadcasts.length=0;
  host.trigger("chat:message",{message:"hello room"});
  const chat=io.broadcasts.filter(x=>x.name==="chat:message");
  assert.equal(chat.length,1); assert.equal(chat[0].room,room.id); assert.equal(chat[0].data.message,"hello room");
});

test("short disconnect keeps a private room and durable reservations after grace expiry",async()=>{
  const {world,io,connect,expireDisconnect}=fixture(), host=connect("host"), guest=connect("guest");
  await host.trigger("room:create",{}); const room=host.last("room:created"); await guest.trigger("room:join",{code:room.code});
  host.disconnect();
  assert.equal(world.getRoomSummary(room.id).hostId,"host");
  assert.equal(world.getRoomSummary(room.id).playerCount,2);
  await expireDisconnect("host");
  assert.equal(world.getPlayerSnapshot("host"),null);
  assert.equal(world.getRoomSummary(room.id).hostId,"guest");
  assert.equal(io.broadcasts.some(x=>x.name==="room:host_changed"&&x.data.hostId==="guest"),true);
  guest.disconnect();
  await expireDisconnect("guest");
  assert.equal(world.getRoomSummary(room.id).playerCount,0);
  assert.equal(world.listPrivateRoomsForPersistence()[0].memberIds.length,2);
});

test("reconnecting the same account cancels pending removal and preserves its private room",async()=>{
  const {world,connect,pendingDisconnects}=fixture();
  const host=connect("host");
  await host.trigger("room:create",{});
  const room=host.last("room:created");
  host.disconnect();
  assert.ok(pendingDisconnects.has("host"));

  const resumed=connect("host","host-reconnected");
  assert.equal(pendingDisconnects.has("host"),false);
  assert.equal(world.getPlayerSnapshot("host").roomId,room.id);
  assert.equal(world.getRoomSummary(room.id).playerCount,1);
  resumed.disconnect();
});

test("a cancelled stale disconnect callback cannot remove a reconnected account",async()=>{
  const fx=fixture();
  const first=fx.connect("host","socket-old");
  first.disconnect();
  const staleTimer=fx.pendingDisconnects.get("host");
  assert.ok(staleTimer);

  const resumed=fx.connect("host","socket-new");
  assert.equal(fx.pendingDisconnects.has("host"),false);

  // Simulate a timer callback already queued by the event loop before clearTimeout ran.
  await staleTimer.callback();

  assert.equal(fx.world.getPlayerSnapshot("host")?.id,"host");
  assert.equal(fx.world.getRoomSummary("nexora-plaza").playerCount,1);
  assert.equal(fx.persistCount,0);
  assert.equal(resumed.last("world:identity").playerId,"host");
});

test("replacing a live socket does not schedule removal for the replacement",()=>{
  const {world,connect,pendingDisconnects}=fixture();
  const first=connect("host","socket-one");
  const second=connect("host","socket-two");
  assert.equal(pendingDisconnects.has("host"),false);
  assert.equal(world.getPlayerSnapshot("host").id,"host");
  assert.equal(second.last("world:identity").playerId,"host");
  assert.equal(first.handlers.disconnect instanceof Function,true);
});

test("room creation, joining, leaving and disconnect cleanup are persisted",async()=>{
  const fx=fixture();
  const {connect}=fx;
  const host=connect("host"), guest=connect("guest");
  await host.trigger("room:create",{});
  const room=host.last("room:created");
  await guest.trigger("room:join",{code:room.code});
  assert.equal(fx.persistCount,2);
  await guest.trigger("room:leave");
  assert.equal(fx.persistCount,3);
  await host.trigger("room:leave");
  assert.equal(fx.persistCount,4);
  assert.equal(fx.world.getRoomSummary(room.id),null);
});
