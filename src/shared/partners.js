/* Partners and the games they back.
   A partner is a row in `clients` (brand or organisation). The MelaPress catalogue names each
   game's partners as plain text (games.partners); `partner_games` is the real link that decides
   what a partner's people see after signing in. Pure helpers, shared by both portals and tests. */
import { buildGameSummary } from "./metrics.js";
import { groupBy } from "./rollups.js";
import { PLATFORMS, REGIONS, labelOf } from "./schema.js";

const norm = (s) => String(s || "").trim().toLowerCase();

/* Does this game's catalogue entry list `name` as a partner? */
export function catalogNamesPartner(game, name) {
  const n = norm(name);
  return !!n && (game.partners || []).some(p => norm(p) === n);
}

/* Ids of the games whose catalogue entry names this partner. */
export function gamesNamingPartner(games, name) {
  return games.filter(g => catalogNamesPartner(g, name)).map(g => g.id);
}

/* Partner names from the catalogue that have no account yet, with the games naming them.
   Sorted by how many games they back, then by name. */
export function unlinkedCatalogPartners(games, clients) {
  const taken = new Set(clients.map(c => norm(c.name)));
  const by = new Map();
  for (const g of games) {
    for (const raw of g.partners || []) {
      const name = String(raw || "").trim();
      const key = norm(name);
      if (!key || taken.has(key)) continue;
      if (!by.has(key)) by.set(key, { name, gameIds: [] });
      const entry = by.get(key);
      if (!entry.gameIds.includes(g.id)) entry.gameIds.push(g.id);
    }
  }
  return [...by.values()].sort((a, b) => b.gameIds.length - a.gameIds.length || a.name.localeCompare(b.name));
}

/* What to insert and delete to turn the current set of game ids into the next one. */
export function diffLinks(current, next) {
  const cur = new Set(current), nxt = new Set(next);
  return { add: [...nxt].filter(id => !cur.has(id)), remove: [...cur].filter(id => !nxt.has(id)) };
}

/* Shares of a metric by platform or region, largest first. */
function shares(rows, keyFn, list, field) {
  const by = groupBy(rows, keyFn);
  const total = [...by.values()].reduce((a, m) => a + m[field], 0);
  if (!total) return [];
  return [...by.entries()]
    .map(([id, m]) => ({ id, label: labelOf(list, id), value: m[field], share: m[field] / total }))
    .filter(x => x.value > 0)
    .sort((a, b) => b.value - a.value);
}

/* What a backer sees for one game: game-level play only (session rows, no placement data),
   over `days` days starting at `from`, compared with the window before it. */
export function buildBackedGameView({ game, rows, prevRows, from, days, health = null, campaigns = [] }) {
  const sess = rows.filter(r => !r.placement_id);
  const prev = prevRows.filter(r => !r.placement_id);
  const sum = buildGameSummary(sess, prev, from, days);
  const playHours = sess.reduce((a, r) => a + (r.playtime_sec || 0), 0) / 3600;
  return {
    game,
    sessions: sum.sessions, sessionsDelta: sum.sessionsDelta,
    players: sum.players, playersDelta: sum.playersDelta,
    avgSession: sum.avgSession,
    playHours,
    series: sum.series.map(d => d.sessions),
    platforms: shares(sess, r => r.platform, PLATFORMS, "sessions"),
    regions: shares(sess, r => r.region, REGIONS, "sessions"),
    hasData: sum.sessions > 0,
    connected: !!(health && health.connected),
    lastEventAt: health ? health.last_event_at : null,
    campaigns,
  };
}

/* Totals across every backed game, for the partner's headline numbers. */
export function backedTotals(views) {
  const t = views.reduce((a, v) => ({
    sessions: a.sessions + v.sessions,
    players: a.players + v.players,
    playHours: a.playHours + v.playHours,
    live: a.live + (v.hasData ? 1 : 0),
  }), { sessions: 0, players: 0, playHours: 0, live: 0 });
  return { ...t, games: views.length, avgSession: t.sessions ? (t.playHours * 60) / t.sessions : 0 };
}
