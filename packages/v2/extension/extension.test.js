import { expect, test } from "bun:test"
import { canConfigure, deliveryQueue, freshEvents, subscription } from "./web-worker.js"
import { cardState } from "../../sidepanel/web-cards.js"

test("only trusted side panel can request account actions", () => {
  const sender = { id:"demo", url:"chrome-extension://demo/side.html" }
  expect(canConfigure(sender,"demo")).toBe(true)
  expect(canConfigure({ ...sender, tab:{id:1} },"demo")).toBe(false)
  expect(canConfigure({ ...sender, url:"chrome-extension://demo/web-frame.html" },"demo")).toBe(false)
})

const prefs = { enabled:true, sites:["gmgn"], types:["normal"], max:3, seconds:8 }
const first = { eventId:"1", revision:1, operation:"upsert", receivedAtMs:Date.now(), eligible:["normal"], chain:"bsc", ca:"0x" + "1".repeat(40) }

test("baseline, shared pending pull, new access version, offline removal", async () => {
  const requests = []
  const batches = []
  const versions = ["a","a","b",null]
  const stream = subscription(() => true, async (path,position) => {
    requests.push(position)
    const accessVersion = versions.shift()
    if (!accessVersion) throw Error("offline")
    return { session:"s", cursor:"c", accessVersion, prefs, events:[first], hasMore:true }
  })
  const tick = () => stream.tick(batch => batches.push(batch.events), () => batches.push(null))
  await Promise.all(Array.from({ length:10 },tick))
  expect(requests).toHaveLength(1)
  await tick()
  await tick()
  await tick()
  expect(requests[1].accessVersion).toBe("a")
  expect(batches).toEqual([[],[first],[],null])
})

test("background queue recovers once within 30s and drops expired or retracted alerts", () => {
  const q = deliveryQueue()
  const now = first.receivedAtMs
  q.add([first],now)
  expect(q.read(now+9000)).toEqual([first])
  q.ack([first])
  expect(q.read(now+9001)).toEqual([])
  q.add([first],now)
  expect(q.read(now+30001)).toEqual([])
  q.add([first,{...first,operation:"retract",revision:2}],now)
  expect(q.read(now)).toEqual([])
  expect(freshEvents(new Map(),{ events:[{...first,revision:2}] },now)).toEqual([])
})

test("real cards clear on reset", () => {
  const cards = cardState()
  cards.update({session:"A",prefs,events:[first]},Date.now())
  expect(cards.cards).toHaveLength(1)
  cards.update({session:"B",prefs,reset:true,events:[]},Date.now())
  expect(cards.cards).toHaveLength(0)
})

test("temporary outage hides before resuming the exact cursor, expiry and denial invalidate it", async () => {
  let clock = first.receivedAtMs
  let status
  const requests = []
  const changes = []
  const stream = subscription(() => true, async (path,position) => {
    requests.push(position)
    if (status) throw Object.assign(Error("failure"), {status})
    return {session:"s",cursor:"c",accessVersion:"a",prefs,events:[first]}
  }, () => clock)
  const tick = () => stream.tick(batch => changes.push(batch.reset ? "baseline" : batch.events.length),
    () => changes.push("clear"), () => changes.push("hide"))
  await tick()
  clock += 1000
  status = 503
  await tick()
  clock += 9000
  status = 0
  await tick()
  expect(requests[2]).toEqual({session:"s",cursor:"c",accessVersion:"a"})
  expect(changes).toEqual(["baseline","hide",1])
  clock += 1000
  status = 401
  await tick()
  expect(changes.at(-1)).toBe("clear")
  clock += 1000
  status = 0
  await tick()
  expect(requests.at(-1).cursor).toBeNull()
  clock += 1000
  status = 502
  await tick()
  clock += 30001
  status = 0
  await tick()
  expect(requests.at(-1).cursor).toBeNull()
  expect(changes.slice(-3)).toEqual(["hide","clear","baseline"])
})

import { platformLogin } from "./api.js"
import { auth, identify } from "../auth.js"
import { openDb, seed } from "../db.js"

test("extension PKCE with auth handler and isolated SQLite, single-use ticket, independent device", async () => {
  const db = openDb()
  seed(db)
  const id = "a".repeat(32)
  const config = { demo:true,origin:"http://127.0.0.1:4260",extensionOrigin:"chrome-extension://" + id }
  const ctx = {db,config,method:"POST",now:Date.now(),req:new Request(config.origin)}
  const web = await auth({...ctx,path:"/auth/demo",body:{userId:"u1"}})
  const req = new Request(config.origin,{headers:{cookie:web.headers.get("Set-Cookie"),origin:config.origin,"X-Radar":"v2"}})
  const identity = identify({...ctx,req})
  const launch = async options => {
    const response = await auth({...ctx,...identity,req,url:new URL(options.url),path:"/auth/extension/authorize",
      body:{session:identity.session.id}})
    return (await response.json()).redirect
  }
  const exchange = async (path,token,body) => {
    const request = new Request(config.origin,{headers:{origin:config.extensionOrigin,"X-Radar":"v2"}})
    const context = {...ctx,path,body,req:request}
    const result = await auth(context)
    await expect(auth(context)).rejects.toThrow()
    return result.json()
  }
  const result = await platformLogin(launch,"https://" + id + ".chromiumapp.org/",exchange)
  const device = identify({...ctx,req:new Request(config.origin,{headers:{Authorization:"Bearer "+result.token}})})
  expect(device.session.kind).toBe("extension")
  expect(device.session.id).not.toBe(identity.session.id)
  expect(device.user.id).toBe("u1")
  db.close()
})

import { createHandler } from "../server.js"
import { sample } from "../db.js"

test("V2 handler delivers post-outage signal, resets on revocation and isolates next account", async () => {
  const db = openDb()
  seed(db)
  const origin = "chrome-extension://" + "a".repeat(32)
  const handler = createHandler(db,{demo:true,extensionOrigin:origin})
  const call = async (path,body,token) => {
    const headers = { "X-Radar":"v2","Content-Type":"application/json" }
    if (body) headers.Origin = origin
    if (token) headers.Authorization = "Bearer " + token
    const response = await handler(new Request("http://127.0.0.1:4260/api/v2" + path,{
      method:body ? "POST" : "GET",headers,body:JSON.stringify(body),
    }))
    expect(response.status).toBe(200)
    return response.json()
  }
  const login = userId => call("/auth/demo",{kind:"extension",userId})
  const user = await login("u1")
  let offline = false
  let clock = Date.now()
  const stream = subscription(() => true, async (path,body) => {
    if (offline) throw Error("offline")
    return call(path,body,user.token)
  },() => clock)
  const batches = []
  const tick = () => stream.tick(batch => batches.push(batch),()=>batches.push(null),()=>{})
  await tick()
  expect(batches[0].reset).toBe(true)
  offline = true
  clock += 1000
  await tick()
  sample(db,0,Date.now())
  offline = false
  clock += 9000
  await tick()
  expect(batches[1].events).toHaveLength(1)
  await call("/alerts/ack",{deliveryId:batches[1].deliveryId},user.token)
  db.query("UPDATE members SET valid=0 WHERE user_id='u1' AND chat_id='c1'").run()
  clock += 1000
  await tick()
  expect(batches[2].reset).toBe(true)
  expect(batches[2].events).toEqual([])
  const other = await login("u2")
  const board = await call("/boards?window=15&chain=all&source=all",undefined,other.token)
  expect(board.events.length).toBeGreaterThan(0)
  expect(board.events.every(event=>event.sourceId==="s2")).toBe(true)
  db.close()
})

test("worker resumes only unconfirmed revisions after server scope validation", async () => {
  const position = {session:"s",cursor:"before",accessVersion:"v"}
  const checkpoint = {position,pending:["1","old","deleted"],confirmed:[["shown",first.receivedAtMs]]}
  const events = [{...first,revision:2},{...first,eventId:"shown"},
    {...first,eventId:"old",receivedAtMs:first.receivedAtMs-30001},
    {...first,eventId:"deleted",operation:"retract",revision:2}]
  for (const accessVersion of ["v","changed"]) {
    const queue = deliveryQueue()
    const requests = []
    const stream = subscription(() => true, async (path,body) => {
      requests.push(body)
      return {...position,accessVersion,cursor:"next",events,prefs,hasMore:true}
    }, () => first.receivedAtMs, checkpoint)
    const tick = () => stream.tick(batch => queue.add(batch.events,first.receivedAtMs),queue.clear)
    await tick()
    expect(requests[0]).toEqual(position)
    const waiting = queue.read(first.receivedAtMs)
    expect(waiting.map(e => [e.eventId,e.revision])).toEqual(accessVersion === "v" ? [["1",2]] : [])
    queue.ack(waiting)
    if (accessVersion === "v") await tick()
    expect(queue.read(first.receivedAtMs)).toEqual([])
  }
})

test("late quote repaints only pending or visible cards without a second notification",()=>{
  const q=deliveryQueue()
  const cards=cardState()
  const now=Date.now()
  const event={...first,receivedAtMs:now}
  const patch={eventId:event.eventId,revision:1,quote:{symbol:"READY",cap:123}}
  q.add([event],now)
  q.enrich([{...patch,revision:2}])
  expect(q.read(now)[0].quote).toBeUndefined()
  q.enrich([patch])
  expect(q.read(now)[0].quote.symbol).toBe("READY")
  q.ack([event])
  q.enrich([patch])
  expect(q.read(now)).toHaveLength(0)
  cards.update({session:"a",prefs,events:[event]},now)
  const card=cards.cards[0]
  card.left=333
  card.ring=false
  const batch={session:"a",prefs,quotes:[patch],events:[]}
  cards.update(batch,now)
  expect(card.latest.quote.symbol).toBe("READY")
  expect(card.left).toBe(333)
  expect(card.ring).toBe(false)
  cards.dismiss(card)
  cards.update(batch,now)
  expect(cards.cards).toHaveLength(0)
})
