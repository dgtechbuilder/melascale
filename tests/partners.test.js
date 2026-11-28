import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogNamesPartner, gamesNamingPartner, unlinkedCatalogPartners, diffLinks, buildBackedGameView, backedTotals } from "../src/shared/partners.js";

const games = [
  { id: "g1", name: "Climate Run", partners: ["Africa Union", "Empact Alumni", "Paritty"] },
  { id: "g2", name: "Orbit Nine", partners: ["Docubox", " africa union "] },
  { id: "g3", name: "Tidewalker", partners: ["Hello Tractor", "Paritty"] },
  { id: "g4", name: "LIMA" },
];

test("catalogue partner names match case- and space-insensitively", () => {
  assert.ok(catalogNamesPartner(games[1], "Africa Union"));
  assert.ok(!catalogNamesPartner(games[1], "Africa"));
  assert.ok(!catalogNamesPartner(games[3], "Africa Union"));
  assert.ok(!catalogNamesPartner(games[0], ""));
  assert.deepEqual(gamesNamingPartner(games, "AFRICA UNION"), ["g1", "g2"]);
});

test("unlinked partners leave out names that already have an account", () => {
  const out = unlinkedCatalogPartners(games, [{ name: "Hello Tractor" }, { name: "africa union" }]);
  assert.deepEqual(out.map(p => p.name), ["Paritty", "Docubox", "Empact Alumni"]);
  assert.deepEqual(out[0].gameIds, ["g1", "g3"]);
});

test("diffLinks gives the inserts and deletes between two sets", () => {
  assert.deepEqual(diffLinks(["a", "b"], ["b", "c"]), { add: ["c"], remove: ["a"] });
  assert.deepEqual(diffLinks([], []), { add: [], remove: [] });
});

const row = (day, extra) => ({ day, placement_id: null, platform: "mobile", region: "emea", impressions: 0, viewable: 0, interactions: 0, clicks: 0, conversions: 0, sessions: 0, players: 0, playtime_sec: 0, ...extra });

test("a backer's view counts game-level play only, never placement rows", () => {
  const rows = [
    row("2026-11-27", { sessions: 10, players: 6, playtime_sec: 6000 }),
    row("2026-11-28", { sessions: 30, players: 20, playtime_sec: 18000, platform: "webgl", region: "na" }),
    row("2026-11-28", { placement_id: "rival-billboard", impressions: 999, sessions: 500 }),
  ];
  const prevRows = [row("2026-10-28", { sessions: 20, players: 10 })];
  const v = buildBackedGameView({ game: games[0], rows, prevRows, from: "2026-11-27", days: 2, health: { connected: true, last_event_at: "2026-11-28T10:00:00Z" } });
  assert.equal(v.sessions, 40);
  assert.equal(v.players, 26);
  assert.equal(v.sessionsDelta, 100);
  assert.equal(v.avgSession, 10);
  assert.equal(v.playHours, 24000 / 3600);
  assert.deepEqual(v.series, [10, 30]);
  assert.deepEqual(v.platforms.map(p => [p.label, p.share]), [["WebGL", 0.75], ["Mobile", 0.25]]);
  assert.deepEqual(v.regions.map(r => r.label), ["North America", "EMEA"]);
  assert.ok(v.hasData && v.connected);
});

test("a game with no events shows as waiting, and totals add up", () => {
  const empty = buildBackedGameView({ game: games[2], rows: [], prevRows: [], from: "2026-11-27", days: 2 });
  assert.equal(empty.hasData, false);
  assert.equal(empty.connected, false);
  assert.deepEqual(empty.platforms, []);
  const full = buildBackedGameView({ game: games[0], rows: [row("2026-11-28", { sessions: 4, players: 2, playtime_sec: 1200 })], prevRows: [], from: "2026-11-27", days: 2 });
  const t = backedTotals([empty, full]);
  assert.deepEqual({ games: t.games, live: t.live, sessions: t.sessions, avgSession: t.avgSession }, { games: 2, live: 1, sessions: 4, avgSession: 5 });
});
