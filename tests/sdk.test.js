import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createIngestHandler, sha256hex } from "../supabase/functions/_shared/ingest-handler.js";
import { createThreeTracker } from "../sdk/three/mela-three.js";

await import("../sdk/mela-sdk.js");
const MelaScale = globalThis.MelaScale;
const esm = await import("../sdk/mela-sdk.mjs");

const KEY = "msk_" + "12".repeat(20);
const ENDPOINT = "https://example.supabase.co/functions/v1/ingest";

/* A fake network that runs the real ingest handler against an in-memory store. */
async function harness({ failFirst = 0, status } = {}) {
  const hash = await sha256hex(KEY);
  const stored = [];
  const store = {
    async findKey(h) { return h === hash ? { id: "k1", game_id: "g1" } : null; },
    async listPlacements() { return [{ id: "pl-1", key: "billboard" }, { id: "pl-2", key: "banner" }]; },
    async getGame() { return { id: "g1", title: "LIMA" }; },
    async insertEvents(rows) { for (const r of rows) if (!stored.some(s => s.event_id && s.event_id === r.event_id)) stored.push(r); },
    async touchKey() {},
  };
  const handle = createIngestHandler(store);
  const calls = [];
  let failures = failFirst;
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (failures > 0) {
      failures--;
      if (status) return new Response(JSON.stringify({ ok: false, error: "busy" }), { status });
      // the request reached the server but the answer was lost: store it, then fail
      await handle(new Request(url, init));
      throw new TypeError("network down");
    }
    return handle(new Request(url, init));
  };
  return { fetch, calls, stored };
}

const memStorage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };

test("exports: the global and the ES module agree", () => {
  assert.equal(typeof MelaScale.init, "function");
  assert.equal(esm.default, MelaScale);
  assert.equal(esm.init, MelaScale.init);
  assert.equal(MelaScale.version, "1.1.0");
});

test("init needs an endpoint and key", () => {
  assert.throws(() => MelaScale.init({}), /endpoint, apiKey/);
});

test("events reach the API in the documented shape, with a session and event ids", async () => {
  const h = await harness();
  const storage = memStorage();
  const mela = MelaScale.init({ endpoint: ENDPOINT, apiKey: KEY, platform: "mobile", region: "emea", fetch: h.fetch, storage, autoTrackPage: false });
  mela.impression("billboard");
  mela.viewable("billboard", { dwell_ms: 1200 });
  mela.interaction("billboard");
  mela.click("billboard");
  mela.conversion({ value: 4.99 }, "billboard");
  mela.levelStart("world-1");
  mela.levelComplete("world-1", { score: 420 });
  mela.levelFail(2);
  mela.track("item_crafted", { item: "hoe" });
  mela.sessionEnd(false);
  await mela.flush();
  await new Promise(r => setTimeout(r, 10));
  const types = h.stored.map(e => e.type);
  assert.deepEqual(types, ["session_start", "impression", "viewable", "interaction", "click", "conversion", "progression", "progression", "progression", "custom", "session_end"]);
  assert.ok(h.stored.every(e => e.session_id === h.stored[0].session_id));
  assert.ok(h.stored.every(e => /^[0-9a-f-]{36}$/.test(e.event_id)));
  assert.equal(new Set(h.stored.map(e => e.event_id)).size, h.stored.length);
  assert.equal(h.stored[1].placement_id, "pl-1");
  assert.equal(h.stored[6].name, "world-1");
  assert.equal(h.stored[7].props.score, 420);
  assert.equal(h.stored[8].name, "2");
  assert.equal(h.stored[9].name, "item_crafted");
  assert.equal(h.stored[0].player_id, storage.getItem("mela-scale.player"));
  assert.equal(h.calls[0].init.headers["x-api-key"], KEY);
});

test("the player id is stable across inits and can be set with identify", async () => {
  const storage = memStorage();
  const a = MelaScale.init({ endpoint: ENDPOINT, apiKey: KEY, storage, fetch: async () => new Response("{}"), autoTrackPage: false });
  const b = MelaScale.init({ endpoint: ENDPOINT, apiKey: KEY, storage, fetch: async () => new Response("{}"), autoTrackPage: false });
  assert.equal(a.playerId, b.playerId);
  a.identify("player-77");
  assert.equal(a.playerId, "player-77");
  a.shutdown(); b.shutdown();
});

test("a lost response is retried and the server keeps one copy", async () => {
  const h = await harness({ failFirst: 1 });
  const mela = MelaScale.init({ endpoint: ENDPOINT, apiKey: KEY, fetch: h.fetch, storage: memStorage(), flushIntervalMs: 20, autoTrackPage: false });
  mela.impression("billboard");
  await mela.flush();
  assert.equal(mela.queued, 2, "batch is back in the queue");
  await new Promise(r => setTimeout(r, 120));
  assert.equal(h.calls.length, 2);
  assert.equal(h.stored.length, 2, "session_start + impression stored once");
  assert.equal(mela.queued, 0);
  mela.shutdown();
});

test("5xx is retried; 4xx is dropped with a warning", async () => {
  const h = await harness({ failFirst: 1, status: 503 });
  const mela = MelaScale.init({ endpoint: ENDPOINT, apiKey: KEY, fetch: h.fetch, storage: memStorage(), flushIntervalMs: 20, autoTrackPage: false });
  mela.track("ping");
  await mela.flush();
  assert.equal(mela.queued, 2);
  await new Promise(r => setTimeout(r, 120));
  assert.equal(h.stored.length, 2);
  mela.shutdown();

  const warnings = [];
  const orig = console.warn;
  console.warn = (m) => warnings.push(m);
  try {
    const bad = MelaScale.init({ endpoint: ENDPOINT, apiKey: "msk_" + "00".repeat(20), fetch: (await harness()).fetch, storage: memStorage(), autoTrackPage: false });
    bad.track("ping");
    await bad.flush();
    assert.equal(bad.queued, 0);
    assert.ok(warnings.some(w => /API key rejected/.test(w)));
    bad.shutdown();
  } finally { console.warn = orig; }
});

test("verify() answers with the game and its placement keys", async () => {
  const h = await harness();
  const mela = MelaScale.init({ endpoint: ENDPOINT, apiKey: KEY, fetch: h.fetch, storage: memStorage(), autoTrackPage: false });
  const r = await mela.verify();
  assert.equal(r.ok, true);
  assert.equal(r.game.title, "LIMA");
  assert.deepEqual(r.placements, ["banner", "billboard"]);
});

test("placement tracker: one impression, one viewable after 1 s at ≥50%, again next session", async () => {
  const h = await harness();
  const mela = MelaScale.init({ endpoint: ENDPOINT, apiKey: KEY, fetch: h.fetch, storage: memStorage(), autoTrackPage: false });
  const t = mela.placement("billboard");
  t.update(0, 0);
  t.update(0.3, 100);          // impression
  t.update(0.6, 200);          // in view from 200
  t.update(0.6, 900);
  t.update(0.2, 1000);         // dropped below: timer resets
  t.update(0.7, 1100);
  t.update(0.7, 2000);
  t.update(0.7, 2100);         // 1000 ms continuous → viewable
  t.update(1, 5000);           // nothing more this session
  mela.sessionEnd(false);
  mela.sessionStart();
  t.update(0.8, 6000);         // new session: impression again
  t.update(0.8, 7000);         // viewable again
  await mela.flush();
  const placementEvents = h.stored.filter(e => e.placement_id).map(e => e.type);
  assert.deepEqual(placementEvents, ["impression", "viewable", "impression", "viewable"]);
  const firstViewable = h.stored.find(e => e.type === "viewable");
  assert.equal(firstViewable.props.dwell_ms, 1000);
});

test("guessRegion maps time zones to reporting regions", () => {
  const g = MelaScale.guessRegion;
  assert.equal(g("Africa/Nairobi"), "emea");
  assert.equal(g("Europe/London"), "emea");
  assert.equal(g("Asia/Dubai"), "emea");
  assert.equal(g("Asia/Tokyo"), "apac");
  assert.equal(g("Australia/Sydney"), "apac");
  assert.equal(g("America/New_York"), "na");
  assert.equal(g("America/Indiana"), "na");
  assert.equal(g("America/Sao_Paulo"), "latam");
  assert.equal(g("America/Mexico_City"), "latam");
  assert.equal(g("UTC"), "unknown");
  assert.equal(g(""), "unknown");
});

test("three.js helper: visible fraction from the camera, then impressions and viewability", async () => {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  const scene = new THREE.Scene();
  const board = new THREE.Mesh(new THREE.BoxGeometry(4, 2, 0.1), new THREE.MeshBasicMaterial());
  scene.add(board);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(20, 20, 0.1), new THREE.MeshBasicMaterial());
  wall.position.set(0, 0, 5);
  wall.visible = false;
  scene.add(wall);
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld();

  const h = await harness();
  const mela = MelaScale.init({ endpoint: ENDPOINT, apiKey: KEY, fetch: h.fetch, storage: memStorage(), autoTrackPage: false });
  const tracker = createThreeTracker(THREE, mela, camera, { scene, occlusion: true });
  tracker.track(board, "billboard");

  assert.ok(Math.abs(tracker.visibleFraction(board) - 1) < 1e-9, "fully in view");
  board.position.x = 10.26;           // half off the right edge (half-width at z=0 is ~10.26)
  scene.updateMatrixWorld(true);
  const half = tracker.visibleFraction(board);
  assert.ok(half > 0.3 && half < 0.7, "partly in view: " + half);
  board.position.x = 40;
  scene.updateMatrixWorld(true);
  assert.equal(tracker.visibleFraction(board), 0, "off screen");
  board.position.set(0, 0, 20);       // behind the camera
  scene.updateMatrixWorld(true);
  assert.equal(tracker.visibleFraction(board), 0, "behind");
  board.position.set(0, 0, -900);     // tiny in the distance
  scene.updateMatrixWorld(true);
  assert.equal(tracker.visibleFraction(board), 0, "too small to count");
  board.position.set(0, 0, 0);
  scene.updateMatrixWorld(true);
  wall.visible = true;                // occluded
  assert.equal(tracker.visibleFraction(board), 0, "occluded");
  wall.visible = false;
  board.parent.visible = false;       // hidden parent
  assert.equal(tracker.visibleFraction(board), 0, "hidden");
  scene.visible = true;

  tracker.update(0);
  tracker.update(600);
  tracker.update(1000);
  tracker.interaction(board);
  await mela.flush();
  assert.deepEqual(h.stored.filter(e => e.placement_id).map(e => e.type), ["impression", "viewable", "interaction"]);
});
