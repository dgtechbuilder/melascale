import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ENGINES, EVENT_FEEDS, guide, quickSnippet } from "../src/admin/snippets.js";
import { EVENT_IDS } from "../supabase/functions/_shared/event-spec.js";
import { progressionByLevel } from "../src/shared/metrics.js";

await import("../sdk/mela-sdk.js");
const MelaScale = globalThis.MelaScale;
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

const ctx = {
  endpoint: "https://abc.supabase.co/functions/v1/ingest",
  key: "msk_" + "9f".repeat(20),
  placements: [{ key: "coastal-market-billboard" }],
  game: { platforms: ["mobile", "webgl"] },
  sdkBase: "https://example.com/melascale/sdk/",
};
const allText = (engine) => {
  const g = guide(engine, ctx);
  return [g.quick, ...g.steps.map(s => (s.code || "") + "\n" + (s.text || ""))].join("\n");
};

test("every engine has a guide filled with the real endpoint, key and placement key", () => {
  for (const e of ENGINES) {
    const t = allText(e.id);
    assert.ok(t.includes(ctx.endpoint), `${e.id}: endpoint`);
    assert.ok(t.includes(ctx.key), `${e.id}: key`);
    assert.ok(t.includes("coastal-market-billboard"), `${e.id}: placement`);
    assert.ok(!/undefined|\[object Object\]/.test(t), `${e.id}: no undefined`);
    assert.ok(quickSnippet(e.id, ctx).length > 50);
  }
});

test("placeholders are used when there's no key or placement yet", () => {
  const t = guide("js", { placements: [], game: { platforms: [] } }).quick;
  assert.match(t, /msk_your_api_key/);
  assert.match(t, /your-placement-key/);
  assert.match(t, /<project>\.supabase\.co/);
});

test("download links point at files the build publishes", () => {
  const published = new Set(["mela-sdk.js", "mela-sdk.mjs", "mela-scale-unity.zip", "mela-scale-unreal.zip", "mela-scale-godot.zip", "mela-scale-js.zip"]);
  for (const e of ENGINES) for (const d of guide(e.id, ctx).downloads) {
    assert.ok(d.href.startsWith(ctx.sdkBase), d.href);
    assert.ok(published.has(d.href.slice(ctx.sdkBase.length)), d.href);
  }
});

test("JavaScript, React and Three.js samples only call methods the SDK has", () => {
  const client = MelaScale.init({ endpoint: ctx.endpoint, apiKey: ctx.key, fetch: async () => new Response("{}"), storage: { getItem: () => "p", setItem() {} }, autoTrackPage: false });
  const tracker = client.placement("x");
  for (const id of ["js", "react", "three"]) {
    for (const [, m] of allText(id).matchAll(/\bmela\.(\w+)\(/g)) assert.equal(typeof client[m], "function", `${id}: mela.${m}`);
    for (const [, m] of allText(id).matchAll(/\bbillboard\.(\w+)\(/g)) assert.equal(typeof tracker[m], "function", `${id}: tracker.${m}`);
  }
  client.shutdown();
  const react = read("sdk/react/mela-react.js");
  for (const [, name] of allText("react").matchAll(/\b(MelaProvider|useMela|usePlacement|usePlacementTracker)\b/g)) assert.match(react, new RegExp(`export function ${name}\\b`));
  const three = read("sdk/three/mela-three.js");
  for (const [, m] of allText("three").matchAll(/\bplacements\.(\w+)\(/g)) assert.match(three, new RegExp(`\\n    ${m}\\(`), `three: placements.${m}`);
});

test("Unity, Unreal and Godot samples only call functions those SDKs define", () => {
  const unity = read("sdk/unity/MelaScale.cs") + read("sdk/unity/MelaPlacement.cs");
  for (const [, m] of allText("unity").matchAll(/\bMelaScale\.(\w+)\(/g)) assert.match(unity, new RegExp(`public static \\w+ ${m}\\(`), `Unity: MelaScale.${m}`);
  for (const [, m] of allText("unity").matchAll(/GetComponent<MelaPlacement>\(\)\.(\w+)\(/g)) assert.match(unity, new RegExp(`public void ${m}\\(`), `Unity: MelaPlacement.${m}`);

  const unrealH = read("sdk/unreal/MelaScale/Source/MelaScale/Public/MelaScaleSubsystem.h");
  for (const [, m] of allText("unreal").matchAll(/(?:Mela->|->)(\w+)\(/g)) assert.match(unrealH, new RegExp(`\\b${m}\\(`), `Unreal: ${m}`);
  const settings = read("sdk/unreal/MelaScale/Source/MelaScale/Public/MelaScaleSettings.h");
  for (const [, k] of allText("unreal").matchAll(/^(\w+)=/gm)) assert.match(settings, new RegExp(`\\b${k}\\b`), `Unreal ini key ${k}`);

  const godot = read("sdk/godot/mela_scale.gd");
  for (const [, m] of allText("godot").matchAll(/\bMelaScale\.(\w+)\(/g)) assert.match(godot, new RegExp(`^func ${m}\\(`, "m"), `Godot: MelaScale.${m}`);
});

test("every event type is documented with what it feeds", () => {
  assert.deepEqual(Object.keys(EVENT_FEEDS).sort(), [...EVENT_IDS].sort());
});

test("progression rows roll up per level with a completion rate", () => {
  const rows = progressionByLevel([
    { type: "progression", name: "level-2", status: "start", events: 10, players: 8 },
    { type: "progression", name: "level-2", status: "complete", events: 6, players: 6 },
    { type: "progression", name: "level-2", status: "fail", events: 3, players: 3 },
    { type: "progression", name: "level-10", status: "complete", events: 2, players: 2 },
    { type: "custom", name: "item_crafted", status: null, events: 5, players: 4 },
  ]);
  assert.deepEqual(rows.map(r => r.level), ["level-2", "level-10"]);
  assert.equal(rows[0].completionRate, 0.6);
  assert.equal(rows[0].players, 8);
  assert.equal(rows[1].completionRate, null);
});
