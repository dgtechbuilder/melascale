import { test } from "node:test";
import assert from "node:assert/strict";
import { EVENT_IDS, PLATFORM_IDS, REGION_IDS, validateEvents, checkBatch, MAX_BATCH } from "../supabase/functions/_shared/event-spec.js";
import { createIngestHandler, sha256hex } from "../supabase/functions/_shared/ingest-handler.js";
import { EVENT_TYPES, PLATFORMS, REGIONS } from "../src/shared/schema.js";
import { validateBatch } from "../src/shared/ingest.js";
import { readFileSync } from "node:fs";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const PL = new Map([["coastal-market-billboard", "pl-1"], ["tractor-wrap", "pl-2"]]);
const base = { session_id: "s-1", player_id: "p-1", platform: "mobile", region: "emea" };

test("the portal's vocabulary matches the ingest API's", () => {
  assert.deepEqual(EVENT_TYPES.map(e => e.id), EVENT_IDS);
  assert.deepEqual(PLATFORMS.map(p => p.id), PLATFORM_IDS);
  assert.deepEqual(REGIONS.map(r => r.id), REGION_IDS);
});

test("the database check constraint allows exactly the API's event types", () => {
  const sql = readFileSync(new URL("../supabase/migrations/0004_ingest_api_v1_1.sql", import.meta.url), "utf8");
  const m = sql.match(/add constraint events_type_check check \(type in \(([\s\S]*?)\)\);/);
  assert.ok(m, "constraint found");
  const ids = [...m[1].matchAll(/'([a-z_]+)'/g)].map(x => x[1]);
  assert.deepEqual(ids.sort(), [...EVENT_IDS].sort());
});

test("valid events become rows with placement ids, names and event ids", () => {
  const { rows, rejected, duplicates } = validateEvents([
    { ...base, event: "session_start", event_id: "aaaaaaaa-1" },
    { ...base, event: "impression", placement: "coastal-market-billboard", event_id: "aaaaaaaa-2" },
    { ...base, event: "progression", props: { status: "complete", level: "world-1", score: 40 } },
    { ...base, event: "progression", props: { status: "start", level: 3 } },
    { ...base, event: "custom", name: "item_crafted", props: { item: "hoe" } },
    { ...base, event: "conversion", props: { value: 4.99 } },
  ], PL, NOW);
  assert.deepEqual(rejected, []);
  assert.equal(duplicates, 0);
  assert.equal(rows.length, 6);
  assert.equal(rows[1].placement_id, "pl-1");
  assert.equal(rows[1].event_id, "aaaaaaaa-2");
  assert.equal(rows[2].name, "world-1");
  assert.equal(rows[3].name, "3");
  assert.equal(rows[4].name, "item_crafted");
  assert.equal(rows[4].type, "custom");
  assert.equal(rows[5].placement_id, null);
  assert.equal(rows[0].ts, new Date(NOW).toISOString());
});

test("bad events are rejected with a reason and their index; the rest still count", () => {
  const { rows, rejected } = validateEvents([
    { ...base, event: "teleport" },
    { ...base, event: "impression" },
    { ...base, event: "impression", placement: "nope" },
    { event: "session_start" },
    { ...base, event: "session_start", platform: "fridge" },
    { ...base, event: "session_start", region: "mars" },
    { ...base, event: "session_start", ts: "yesterday-ish" },
    { ...base, event: "session_start", event_id: "short" },
    { ...base, event: "custom" },
    { ...base, event: "custom", name: "has spaces" },
    { ...base, event: "progression", props: { status: "won", level: "1" } },
    { ...base, event: "progression", props: { status: "start" } },
    { ...base, event: "session_start", props: { blob: "x".repeat(5000) } },
    null,
    [1, 2],
    { ...base, event: "session_start" },
  ], PL, NOW);
  assert.equal(rows.length, 1);
  assert.deepEqual(rejected.map(r => r.index), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  assert.match(rejected[0].reason, /Unknown event/);
  assert.match(rejected[1].reason, /needs a placement/);
  assert.match(rejected[2].reason, /Unknown placement/);
  assert.match(rejected[3].reason, /session_id/);
  assert.match(rejected[8].reason, /name/);
  assert.match(rejected[10].reason, /status/);
  assert.match(rejected[11].reason, /level/);
  assert.match(rejected[12].reason, /4096/);
});

test("future timestamps are clamped to now; past ones are kept", () => {
  const { rows } = validateEvents([
    { ...base, event: "session_start", ts: "2030-01-01T00:00:00Z" },
    { ...base, event: "session_start", ts: "2026-12-10T08:00:00Z" },
  ], PL, NOW);
  assert.equal(rows[0].ts, new Date(NOW).toISOString());
  assert.equal(rows[1].ts, "2026-12-10T08:00:00.000Z");
});

test("a repeated event_id inside one batch is stored once", () => {
  const ev = { ...base, event: "session_start", event_id: "dup-12345" };
  const { rows, duplicates } = validateEvents([ev, ev, { ...ev, event_id: "other-1234" }], PL, NOW);
  assert.equal(rows.length, 2);
  assert.equal(duplicates, 1);
});

test("batch-level checks", () => {
  assert.equal(checkBatch({}).status, 400);
  assert.equal(checkBatch(new Array(MAX_BATCH + 1).fill({})).status, 413);
  assert.equal(checkBatch([]), null);
  // the demo wrapper reports the same thing as a rejection at index -1
  assert.equal(validateBatch("nope", []).rejected[0].index, -1);
});

/* ── the HTTP handler, with an in-memory store ── */
const KEY = "msk_" + "ab".repeat(20);
async function makeStore() {
  const hash = await sha256hex(KEY);
  const store = {
    keys: [{ id: "k1", game_id: "g1", hash }],
    events: [],
    touched: 0,
    failInsert: false,
    async findKey(h) { return store.keys.find(k => k.hash === h) || null; },
    async listPlacements(gameId) { return gameId === "g1" ? [{ id: "pl-1", key: "coastal-market-billboard" }] : []; },
    async getGame(id) { return { id, title: "LIMA" }; },
    async insertEvents(rows) {
      if (store.failInsert) throw new Error("db down");
      for (const r of rows) {
        if (r.event_id && store.events.some(e => e.game_id === r.game_id && e.event_id === r.event_id)) continue;
        store.events.push(r);
      }
    },
    async touchKey() { store.touched++; },
  };
  return store;
}
const post = (body, headers = { "x-api-key": KEY }, path = "") =>
  new Request("https://x.supabase.co/functions/v1/ingest" + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

test("POST stores valid events and answers accepted/rejected", async () => {
  const store = await makeStore();
  const handle = createIngestHandler(store, () => NOW);
  const res = await handle(post({ events: [
    { ...base, event: "impression", placement: "coastal-market-billboard", event_id: "evt-00000001" },
    { ...base, event: "click" },
  ] }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.accepted, 1);
  assert.equal(body.rejected.length, 1);
  assert.equal(store.events.length, 1);
  assert.equal(store.events[0].game_id, "g1");
  assert.equal(store.events[0].source, "sdk");
  assert.equal(store.touched, 1);
});

test("a retried batch is stored once", async () => {
  const store = await makeStore();
  const handle = createIngestHandler(store, () => NOW);
  const batch = { events: [{ ...base, event: "session_start", event_id: "evt-00000009" }] };
  await handle(post(batch));
  const again = await (await handle(post(batch))).json();
  assert.equal(again.accepted, 1);
  assert.equal(store.events.length, 1);
});

test("the key can go in ?key= for sendBeacon (text/plain body)", async () => {
  const store = await makeStore();
  const handle = createIngestHandler(store, () => NOW);
  const req = new Request("https://x.supabase.co/functions/v1/ingest?key=" + KEY, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ events: [{ ...base, event: "session_end", props: { duration_sec: 30 } }] }) });
  const res = await handle(req);
  assert.equal(res.status, 200);
  assert.equal(store.events.length, 1);
});

test("errors: 401 for missing/unknown keys, 400 for bad JSON, 413 for big batches, 405, 500 on store failure", async () => {
  const store = await makeStore();
  const handle = createIngestHandler(store, () => NOW);
  assert.equal((await handle(post({ events: [] }, {}))).status, 401);
  assert.equal((await handle(post({ events: [] }, { "x-api-key": "msk_" + "cd".repeat(20) }))).status, 401);
  assert.equal((await handle(post({ events: [] }, { "x-api-key": "nope" }))).status, 401);
  assert.equal((await handle(post("{not json"))).status, 400);
  assert.equal((await handle(post({ nothing: true }))).status, 400);
  assert.equal((await handle(post({ events: new Array(501).fill({ ...base, event: "session_start" }) }))).status, 413);
  assert.equal((await handle(new Request("https://x/functions/v1/ingest", { method: "PUT", headers: { "x-api-key": KEY } }))).status, 405);
  const pre = await handle(new Request("https://x/functions/v1/ingest", { method: "OPTIONS" }));
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get("access-control-allow-headers"), /x-api-key/);
  store.failInsert = true;
  const res = await handle(post({ events: [{ ...base, event: "session_start" }] }));
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /Retry/);
});

test("GET checks a key and lists the game's placement keys", async () => {
  const store = await makeStore();
  const handle = createIngestHandler(store, () => NOW);
  const res = await handle(new Request("https://x/functions/v1/ingest", { headers: { "x-api-key": KEY } }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, api_version: "1.1", game: { id: "g1", title: "LIMA" }, placements: ["coastal-market-billboard"] });
});
