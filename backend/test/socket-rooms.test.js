import test from "node:test";
import assert from "node:assert/strict";
import { RoomManager } from "../src/room-manager.js";
import { attachRoomSocket } from "../src/socket-rooms.js";

class Socket {
  constructor(id) { this.id=id; this.data={}; this.handlers={}; this.sent=[]; this.broadcasts=[]; }
  on(name, fn) { this.handlers[name]=fn; }
  emit(name, data) { this.sent.push({name,data}); }
  trigger(name, data) { this.handlers[name]?.(data); }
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
      disconnectGraceMs:45_000,scheduleTimeout,cancelTimeout});
    return socket;
  };
  const expireDisconnect=playerId=>{
    const timer=pendingDisconnects.get(playerId);
    assert.ok(timer,`expected pending disconnect for ${playerId}`);
    timers.delete(timer.id);
    timer.callback();
  };
  return {world,io,connect,pendingDisconnects,timers,expireDisconnect};
}

test("socket create/join events enforce invite-code membership",()=>{
  const {world,connect}=fixture(), host=connect("host"), guest=connect("guest");
  host.trigger("room:create",{}); const room=host.last("room:created");
  guest.trigger("room:join",{code:room.code.toLowerCase()});
  assert.equal(guest.last("room:joined").id,room.id);
  assert.equal(world.getRoomSummary(room.id).playerCount,2);
});

test("socket chat is scoped to the current private room",()=>{
  const {io,connect}=fixture(), host=connect("host"), guest=connect("guest");
  host.trigger("room:create",{}); const room=host.last("room:created");
  guest.trigger("room:join",{code:room.code}); io.broadcasts.length=0;
  host.trigger("chat:message",{message:"hello room"});
  const chat=io.broadcasts.filter(x=>x.name==="chat:message");
  assert.equal(chat.length,1); assert.equal(chat[0].room,room.id); assert.equal(chat[0].data.message,"hello room");
});

test("short disconnect keeps a private room alive until the grace period expires",()=>{
  const {world,io,connect,expireDisconnect}=fixture(), host=connect("host"), guest=connect("guest");
  host.trigger("room:create",{}); const room=host.last("room:created"); guest.trigger("room:join",{code:room.code});
  host.disconnect();
  assert.equal(world.getRoomSummary(room.id).hostId,"host");
  assert.equal(world.getRoomSummary(room.id).playerCount,2);
  expireDisconnect("host");
  assert.equal(world.getPlayerSnapshot("host"),null);
  assert.equal(world.getRoomSummary(room.id).hostId,"guest");
  assert.equal(io.broadcasts.some(x=>x.name==="room:host_changed"&&x.data.hostId==="guest"),true);
  guest.disconnect();
  expireDisconnect("guest");
  assert.equal(world.getRoomSummary(room.id),null);
});

test("reconnecting the same account cancels pending removal and preserves its private room",()=>{
  const {world,connect,pendingDisconnects}=fixture();
  const host=connect("host");
  host.trigger("room:create",{});
  const room=host.last("room:created");
  host.disconnect();
  assert.ok(pendingDisconnects.has("host"));

  const resumed=connect("host","host-reconnected");
  assert.equal(pendingDisconnects.has("host"),false);
  assert.equal(world.getPlayerSnapshot("host").roomId,room.id);
  assert.equal(world.getRoomSummary(room.id).playerCount,1);
  resumed.disconnect();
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
