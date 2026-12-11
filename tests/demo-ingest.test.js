import { test } from "node:test";
import assert from "node:assert/strict";
import { demoApi } from "../src/shared/api/demo.js";
import { isoDay, addDays } from "../src/shared/format.js";

const today = isoDay();

test("demo backend: keys for every game, key check, dedupe, progression and custom counts", async () => {
  await demoApi.reset();
  const games = await demoApi.listGames();
  const game = games.find(g => g.seeded) || games[0];
  const placements = await demoApi.listPlacements(game.id);
  const { key } = await demoApi.createApiKey(game.id, "Test build");
  const other = games.find(g => g.id !== game.id);
  await demoApi.createApiKey(other.id, "Other build");

  const all = await demoApi.listApiKeys();
  assert.ok(all.some(k => k.game_id === game.id) && all.some(k => k.game_id === other.id));
  assert.ok(all.every(k => !("hash" in k)), "hashes never leave the store");
  assert.ok((await demoApi.listApiKeys(game.id)).every(k => k.game_id === game.id));

  const v = await demoApi.verifyKey(key);
  assert.equal(v.ok, true);
  assert.equal(v.game.id, game.id);
  assert.deepEqual(v.placements, placements.map(p => p.key).sort());
  await assert.rejects(demoApi.verifyKey("msk_" + "0".repeat(40)), e => e.status === 401);
  await assert.rejects(demoApi.verifyKey("nope"), e => e.status === 401);

  const base = { session_id: "s-demo", player_id: "p-1", platform: "mobile", region: "emea" };
  const batch = [
    { ...base, event_id: "demo-0001", event: "progression", props: { status: "start", level: "world-1" } },
    { ...base, event_id: "demo-0002", event: "progression", props: { status: "complete", level: "world-1" } },
    { ...base, event_id: "demo-0003", event: "custom", name: "item_crafted" },
    { ...base, event_id: "demo-0004", event: "impression", placement: placements[0].key },
  ];
  const r1 = await demoApi.ingest(key, batch);
  assert.deepEqual([r1.accepted, r1.rejected.length], [4, 0]);
  const r2 = await demoApi.ingest(key, batch);   // a retry
  assert.equal(r2.accepted, 4);

  const bd = await demoApi.getEventBreakdown({ gameId: game.id, from: addDays(today, -1), to: today });
  const find = (type, name, status) => bd.find(r => r.type === type && r.name === name && r.status === status);
  assert.equal(find("progression", "world-1", "start").events, 1, "stored once despite the retry");
  assert.equal(find("progression", "world-1", "complete").players, 1);
  assert.equal(find("custom", "item_crafted", null).events, 1);
  const outOfRange = await demoApi.getEventBreakdown({ gameId: game.id, from: addDays(today, -40), to: addDays(today, -35) });
  assert.equal(outOfRange.length, 0);

  const events = await demoApi.listEvents({ gameId: game.id, limit: 10 });
  assert.equal(events.filter(e => e.event_id === "demo-0003").length, 1);
  assert.equal(events.find(e => e.event_id === "demo-0003").name, "item_crafted");

  await assert.rejects(demoApi.ingest(key, { not: "an array" }), e => e.status === 400);
});

test("demo simulator sends progression and custom events through the same rules", async () => {
  await demoApi.reset();
  for (let i = 0; i < 30; i++) demoApi.simulateTick();
  const games = await demoApi.listGames();
  let total = 0;
  for (const g of games) total += (await demoApi.getEventBreakdown({ gameId: g.id, from: today, to: today })).length;
  assert.ok(total > 0);
});
