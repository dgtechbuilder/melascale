/* Demo backend: the whole platform in the browser (localStorage).
   Used when no Supabase project is configured, e.g. on GitHub Pages. */
import { buildSeed } from "../seed.js";
import { addDays, isoDay, hashString } from "../format.js";
import { validateBatch } from "../ingest.js";
import { API_VERSION } from "../../../supabase/functions/_shared/event-spec.js";
import { applyEventToRollups, rollupMapToRows, syntheticRows } from "../rollups.js";
import { gameKey } from "../catalog.js";
import { catalogNamesPartner, diffLinks } from "../partners.js";
import { newShareToken, shareStatus } from "../share.js";

const STORAGE_KEY = "mela-scale.demo.v1";
const SESSION_KEY = "mela-scale.demo.session"; // + ".staff" / ".client": each portal keeps its own demo login
const MAX_EVENTS = 400;
const MAX_SEEN_IDS = 5000;
const MAX_BREAKDOWN_PLAYERS = 2000;

let state = null;
const listeners = new Set();
const synthCache = new Map();

function load() {
  if (state) return withDefaults(state);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) state = JSON.parse(raw);
  } catch (e) { state = null; }
  if (!state || !state.games) state = buildSeed(isoDay());
  if (!state.partner_games) upgradeForPartners(state);
  return withDefaults(state);
}

/* Fields added after a workspace may have been saved (or rebuilt by reset()). */
function withDefaults(s) {
  if (!s.share_links) s.share_links = [];
  if (!s.event_breakdown) s.event_breakdown = {};
  if (!s.seen_event_ids) s.seen_event_ids = {};
  return s;
}

/* Workspaces saved before partner logins: add the seed's partner accounts and links. */
function upgradeForPartners(s) {
  const seed = buildSeed(isoDay());
  for (const c of seed.clients) if (!s.clients.some(x => x.id === c.id)) s.clients.push(c);
  for (const u of seed.client_users) if (!s.client_users.some(x => x.id === u.id)) s.client_users.push(u);
  s.partner_games = seed.partner_games.filter(l => s.clients.some(c => c.id === l.client_id) && s.games.some(g => g.id === l.game_id));
  s.partners_linked = [];
}

/* Link partner accounts to catalogue games that name them, once per game. */
function autoLinkPartners(s) {
  let changed = false;
  s.partners_linked = s.partners_linked || [];
  for (const g of s.games) {
    if (!g.partners || !g.partners.length || s.partners_linked.includes(g.id)) continue;
    for (const c of s.clients) {
      if (catalogNamesPartner(g, c.name) && !s.partner_games.some(l => l.client_id === c.id && l.game_id === g.id)) {
        s.partner_games.push({ client_id: c.id, game_id: g.id, created_at: now() });
      }
    }
    s.partners_linked.push(g.id);
    changed = true;
  }
  return changed;
}
function emit() { listeners.forEach(fn => { try { fn(); } catch (e) {} }); }
function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* storage full or blocked: keep in memory */ }
  listeners.forEach(fn => { try { fn(); } catch (e) {} });
}
const uid = (p) => p + "_" + Math.random().toString(36).slice(2, 10);
const now = () => new Date().toISOString();
const clone = (x) => JSON.parse(JSON.stringify(x));

async function sha256(text) {
  try {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
  } catch (e) {
    return "fnv" + hashString(text).toString(16);
  }
}
function randomKey() {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return "msk_" + Array.from(bytes).map(b => b.toString(16).padStart(2, "0")).join("");
}

// Cross-tab sync: the admin portal and client portal see each other's writes.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY) { state = null; synthCache.clear(); emit(); }
    if (e.key && e.key.startsWith(SESSION_KEY)) emit();
  });
}

export const demoApi = {
  mode: "demo",
  capabilities: { simulate: true, reset: true },

  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  /* ── auth (demo: pick who you are) ── */
  async getSession(portal = "client") {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY + "." + portal) || "null"); } catch (e) { return null; }
  },
  async signInAsStaff() {
    const s = load().staff[0];
    const session = { kind: "staff", email: s.email, name: s.name };
    try { localStorage.setItem(SESSION_KEY + ".staff", JSON.stringify(session)); } catch (e) {}
    emit();
    return session;
  },
  async signInAsClient(clientId) {
    const c = load().clients.find(x => x.id === clientId);
    if (!c) throw new Error("Unknown client account");
    const u = load().client_users.find(x => x.client_id === clientId);
    const session = { kind: "client", client_id: clientId, email: u ? u.email : c.contact_email, name: c.name };
    try { localStorage.setItem(SESSION_KEY + ".client", JSON.stringify(session)); } catch (e) {}
    emit();
    return session;
  },
  async signInWithEmail() { throw new Error("Email sign-in needs a Supabase project. In demo mode, pick an account."); },
  async signOut(portal = "client") { try { localStorage.removeItem(SESSION_KEY + "." + portal); } catch (e) {} emit(); },

  /* ── games ── */
  async listGames() { return clone(load().games); },
  async saveGame(g) {
    const s = load();
    if (g.id) {
      const i = s.games.findIndex(x => x.id === g.id);
      s.games[i] = { ...s.games[i], ...g };
    } else {
      if (s.games.some(x => x.slug === g.slug)) throw new Error(`A game with the id "${g.slug}" already exists`);
      g = { ...g, id: uid("g"), created_at: now(), seeded: false, mau: g.mau || 0, dau: 0 };
      s.games.push(g);
    }
    synthCache.clear();
    save();
    return clone(s.games.find(x => x.id === g.id));
  },

  /* ── placements ── */
  async listPlacements(gameId) {
    const all = load().placements;
    return clone(gameId ? all.filter(p => p.game_id === gameId) : all);
  },
  async savePlacement(p) {
    const s = load();
    if (p.id) {
      const i = s.placements.findIndex(x => x.id === p.id);
      s.placements[i] = { ...s.placements[i], ...p };
    } else {
      if (s.placements.some(x => x.game_id === p.game_id && x.key === p.key)) throw new Error(`Placement key "${p.key}" is already used in this game`);
      p = { ...p, id: uid("p") };
      s.placements.push(p);
    }
    synthCache.clear();
    save();
    return clone(p);
  },
  async deletePlacement(id) {
    const s = load();
    if (s.campaigns.some(c => c.placement_ids.includes(id))) throw new Error("This placement is part of a campaign. Remove it from the campaign first.");
    s.placements = s.placements.filter(p => p.id !== id);
    save();
  },

  /* ── clients & their users ── */
  async listClients() { return clone(load().clients); },
  async saveClient(c) {
    const s = load();
    if (c.id) {
      const i = s.clients.findIndex(x => x.id === c.id);
      s.clients[i] = { ...s.clients[i], ...c };
    } else {
      c = { ...c, id: uid("c"), created_at: now(), hue: hashString(c.name) % 360 };
      s.clients.push(c);
    }
    save();
    return clone(c);
  },
  async listClientUsers(clientId) {
    const all = load().client_users;
    return clone(clientId ? all.filter(u => u.client_id === clientId) : all);
  },
  async addClientUser(clientId, email) {
    const s = load();
    if (s.client_users.some(u => u.client_id === clientId && u.email.toLowerCase() === email.toLowerCase())) throw new Error("That person already has access");
    const u = { id: uid("cu"), client_id: clientId, email, role: "viewer", created_at: now() };
    s.client_users.push(u);
    save();
    return clone(u);
  },
  async removeClientUser(id) {
    const s = load();
    s.client_users = s.client_users.filter(u => u.id !== id);
    save();
  },
  async sendSignInLink() { throw new Error("Sign-in emails need a Supabase project. In demo mode, use View as client."); },

  /* ── games each partner backs ── */
  async listPartnerGames(filter = {}) {
    let all = load().partner_games;
    if (filter.clientId) all = all.filter(l => l.client_id === filter.clientId);
    return clone(all);
  },
  async setPartnerGames(clientId, gameIds) {
    const s = load();
    const { add, remove } = diffLinks(s.partner_games.filter(l => l.client_id === clientId).map(l => l.game_id), gameIds);
    s.partner_games = s.partner_games.filter(l => !(l.client_id === clientId && remove.includes(l.game_id)));
    for (const game_id of add) s.partner_games.push({ client_id: clientId, game_id, created_at: now() });
    save();
    return clone(s.partner_games.filter(l => l.client_id === clientId));
  },

  /* ── campaigns ── */
  async listCampaigns(filter = {}) {
    let all = load().campaigns;
    if (filter.clientId) all = all.filter(c => c.client_id === filter.clientId);
    if (filter.gameId) all = all.filter(c => c.game_id === filter.gameId);
    return clone(all);
  },
  async saveCampaign(c) {
    const s = load();
    if (c.id) {
      const i = s.campaigns.findIndex(x => x.id === c.id);
      s.campaigns[i] = { ...s.campaigns[i], ...c };
    } else {
      c = { ...c, id: uid("cmp") };
      s.campaigns.push(c);
    }
    save();
    return clone(c);
  },
  async deleteCampaign(id) {
    const s = load();
    s.campaigns = s.campaigns.filter(c => c.id !== id);
    save();
  },

  /* ── API keys ── */
  /* All keys, or one game's. The hash never leaves the store. */
  async listApiKeys(gameId) {
    return clone(load().api_keys.filter(k => !gameId || k.game_id === gameId)).map(({ hash, ...k }) => k);
  },
  async createApiKey(gameId, label) {
    const key = randomKey();
    const rec = { id: uid("k"), game_id: gameId, label: label || "Game client", prefix: key.slice(0, 12), hash: await sha256(key), created_at: now(), last_used_at: null, revoked_at: null };
    const s = load();
    s.api_keys.push(rec);
    save();
    const { hash, ...pub } = rec;
    return { key, record: pub };
  },
  async revokeApiKey(id) {
    const s = load();
    const k = s.api_keys.find(x => x.id === id);
    if (k) k.revoked_at = now();
    save();
  },

  /* ── ingest: what a game calls (same rules and answers as the edge function) ── */
  async ingest(apiKey, events) {
    const key = await keyFor(apiKey);
    return ingestForGame(key.game_id, events, key);
  },
  /* GET on the ingest endpoint: is this key good, and which placement keys can it send? */
  async verifyKey(apiKey) {
    const key = await keyFor(apiKey);
    const s = load();
    const game = s.games.find(g => g.id === key.game_id);
    return {
      ok: true, api_version: API_VERSION,
      game: { id: key.game_id, title: game ? game.name : null },
      placements: s.placements.filter(p => p.game_id === key.game_id).map(p => p.key).sort(),
    };
  },

  async listEvents({ gameId, limit = 50 } = {}) {
    let ev = load().events;
    if (gameId) ev = ev.filter(e => e.game_id === gameId);
    return clone(ev.slice(-limit).reverse());
  },

  /* ── analytics ── */
  async getRollups({ gameId, from, to }) {
    const s = load();
    const game = s.games.find(g => g.id === gameId);
    if (!game) return [];
    const placements = s.placements.filter(p => p.game_id === gameId);
    const ck = [gameId, from, to, placements.length].join("|");
    if (!synthCache.has(ck)) synthCache.set(ck, syntheticRows(game, placements, from, to));
    const byId = Object.fromEntries(s.placements.map(p => [p.id, p]));
    const live = rollupMapToRows(s.live_rollups[gameId] || {}, gameId, byId).filter(r => r.day >= from && r.day <= to);
    return synthCache.get(ck).concat(live);
  },

  /* Unique players exposed to these placements. Synthetic history has no player ids,
     so the demo estimates reach from daily exposure with a repeat-visit factor. */
  async getReach({ gameId, placementIds, from, to }) {
    const rows = await demoApi.getRollups({ gameId, from, to });
    const set = new Set(placementIds);
    let exposures = 0;
    for (const r of rows) if (r.placement_id && set.has(r.placement_id)) exposures += r.viewable;
    const s = load();
    const ids = new Set(s.events.filter(e => e.game_id === gameId && set.has(e.placement_id) && e.ts.slice(0, 10) >= from && e.ts.slice(0, 10) <= to).map(e => e.player_id || e.session_id));
    return Math.round(exposures * 0.38) + ids.size;
  },

  /* Progression and custom events per game: one row per (type, name, status). */
  async getEventBreakdown({ gameId, from, to }) {
    const days = load().event_breakdown[gameId] || {};
    const out = new Map();
    for (const [day, entries] of Object.entries(days)) {
      if (day < from || day > to) continue;
      for (const [k, v] of Object.entries(entries)) {
        const row = out.get(k) || { type: v.type, name: v.name, status: v.status, events: 0, players: new Set(), last_at: null };
        row.events += v.events;
        v.players.forEach(p => row.players.add(p));
        if (!row.last_at || v.last_at > row.last_at) row.last_at = v.last_at;
        out.set(k, row);
      }
    }
    return [...out.values()].map(r => ({ ...r, players: r.players.size })).sort((a, b) => b.events - a.events);
  },

  async ingestHealth() {
    const s = load();
    const today = isoDay();
    return s.games.map(g => {
      const ev = s.events.filter(e => e.game_id === g.id);
      const last = ev.length ? ev[ev.length - 1].ts : null;
      const keys = s.api_keys.filter(k => k.game_id === g.id && !k.revoked_at);
      const synthetic = g.seeded && g.dau ? Math.round(g.dau * 9.5) : 0;
      const liveToday = Object.entries(s.live_rollups[g.id] || {}).filter(([k]) => k.startsWith(today))
        .reduce((a, [, m]) => a + m.sessions + m.impressions + m.viewable + m.interactions + m.clicks + m.conversions, 0);
      return {
        game_id: g.id,
        keys: keys.length,
        last_event_at: last || (g.seeded ? new Date(Date.now() - 60_000 * (1 + (hashString(g.id) % 9))).toISOString() : null),
        events_today: synthetic + liveToday,
        connected: g.seeded || ev.length > 0,
      };
    });
  },

  /* ── read-only share links ──
     Same rules as the database (supabase/migrations/0002): staff share any campaign, a client
     user shares their own client's active campaigns, only a hash of the token is kept.
     Demo data lives in this browser, so a demo link opens only here. */
  async listShareLinks(campaignId) {
    canShare(campaignId);
    return clone(load().share_links.filter(l => l.campaign_id === campaignId)).map(({ token_hash, ...l }) => l)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  },
  async createShareLink(campaignId, { label, expiresAt } = {}) {
    const c = canShare(campaignId);
    if (c.status !== "active") throw new Error("Draft campaigns can't be shared");
    if (expiresAt && new Date(expiresAt) <= new Date()) throw new Error("The expiry date is in the past");
    const token = newShareToken();
    const who = currentSession();
    const rec = { id: uid("sl"), campaign_id: campaignId, label: (label || "").trim() || "Shared link", prefix: token.slice(0, 6),
      token_hash: await sha256(token), created_by: who ? who.email : null, created_at: now(), expires_at: expiresAt || null,
      revoked_at: null, last_viewed_at: null, view_count: 0 };
    load().share_links.push(rec);
    save();
    const { token_hash, ...pub } = rec;
    return { token, record: pub };
  },
  async revokeShareLink(id) {
    const s = load();
    const l = s.share_links.find(x => x.id === id);
    if (!l) throw new Error("Not allowed to revoke this link");
    canShare(l.campaign_id);
    if (!l.revoked_at) l.revoked_at = now();
    save();
  },

  /* Token-only reads for the share page: no session needed. */
  async getSharedCampaign(token) {
    const s = load();
    const hit = await sharedCampaign(token);
    if (!hit) return null;
    const { link, campaign } = hit;
    link.view_count += 1;
    link.last_viewed_at = now();
    save();
    const client = s.clients.find(c => c.id === campaign.client_id) || { id: campaign.client_id, name: "Client" };
    const placements = s.placements.filter(p => campaign.placement_ids.includes(p.id));
    return clone({
      link: { label: link.label, expires_at: link.expires_at },
      campaign: { id: campaign.id, client_id: campaign.client_id, game_id: campaign.game_id, name: campaign.name, start_date: campaign.start_date,
        end_date: campaign.end_date, budget: campaign.budget, conversion_value: campaign.conversion_value, status: campaign.status, placement_ids: campaign.placement_ids },
      client: { id: client.id, name: client.name, hue: client.hue },
      game: s.games.find(g => g.id === campaign.game_id),
      placements,
    });
  },
  async getSharedRollups(token, from, to) {
    const { campaign } = await sharedOrThrow(token);
    const ids = new Set(campaign.placement_ids);
    const rows = await demoApi.getRollups({ gameId: campaign.game_id, from, to });
    return rows.filter(r => !r.placement_id || ids.has(r.placement_id));
  },
  async getSharedReach(token, from, to) {
    const { campaign } = await sharedOrThrow(token);
    return demoApi.getReach({ gameId: campaign.game_id, placementIds: campaign.placement_ids, from, to });
  },
  async getSharedEvents(token, limit = 60) {
    const { campaign } = await sharedOrThrow(token);
    const ids = new Set(campaign.placement_ids);
    return clone(load().events.filter(e => e.game_id === campaign.game_id && ids.has(e.placement_id)).slice(-limit).reverse())
      .map(({ type, placement_id, platform, region, ts }) => ({ type, placement_id, platform, region, ts }));
  },

  /* ── live catalogue ──
     Games from the MelaPress catalogue join the demo workspace. A demo game with the
     same first word (HIRU, IMAGINARIUM) takes the catalogue's name and description and
     keeps its placements and traffic; the rest are added with no traffic yet. */
  syncCatalog(catalog) {
    const s = load();
    let changed = false;
    for (const c of catalog) {
      const match = s.games.find(g => g.catalog_id === c.catalog_id)
        || s.games.find(g => !g.catalog_id && (g.slug === c.slug || gameKey(g.name) === gameKey(c.name)));
      if (match) {
        const next = { ...match, catalog_id: c.catalog_id, catalog_source: c.catalog_source, name: c.name, subtitle: c.subtitle,
          description: c.description || match.description, release_status: c.release_status,
          partners: c.partners || [], countries: c.countries || [] };
        if (JSON.stringify(next) !== JSON.stringify(match)) { Object.assign(match, next); changed = true; }
      } else {
        s.games.push({ ...c, seeded: false });
        changed = true;
      }
    }
    if (autoLinkPartners(s)) changed = true;
    if (changed) { synthCache.clear(); save(); }
    return changed;
  },

  /* ── demo-only helpers ── */
  async reset() {
    state = buildSeed(isoDay());
    synthCache.clear();
    save();
  },
  simulateTick() {
    const s = load();
    const live = s.games.filter(g => g.status === "live" || g.status === "beta");
    if (!live.length) return;
    const game = live[Math.floor(Math.random() * live.length)];
    const pls = s.placements.filter(p => p.game_id === game.id);
    const plats = game.platforms && game.platforms.length ? game.platforms : ["webgl"];
    const platform = plats[Math.floor(Math.random() * plats.length)];
    const region = ["na", "emea", "apac", "latam"][Math.floor(Math.random() * 4)];
    const sid = "sim-" + Math.random().toString(36).slice(2, 8);
    const pid = "player-" + Math.floor(Math.random() * 5000);
    const batch = [{ event: "session_start", session_id: sid, player_id: pid, platform, region }];
    // Game progress and one custom event, so the progression and custom-event cards have something to show.
    const level = "level-" + (1 + Math.floor(Math.random() * 5));
    batch.push({ event: "progression", session_id: sid, player_id: pid, platform, region, props: { status: "start", level } });
    batch.push({ event: "progression", session_id: sid, player_id: pid, platform, region, props: { status: Math.random() < 0.72 ? "complete" : "fail", level, score: Math.round(Math.random() * 900) } });
    if (Math.random() < 0.4) batch.push({ event: "custom", name: ["item_crafted", "shop_opened", "tutorial_skipped"][Math.floor(Math.random() * 3)], session_id: sid, player_id: pid, platform, region });
    for (const p of pls) {
      if (Math.random() < 0.55) {
        batch.push({ event: "impression", placement: p.key, session_id: sid, player_id: pid, platform, region });
        if (Math.random() < 0.8) batch.push({ event: "viewable", placement: p.key, session_id: sid, player_id: pid, platform, region });
        if (Math.random() < 0.12) batch.push({ event: "interaction", placement: p.key, session_id: sid, player_id: pid, platform, region });
      }
    }
    batch.push({ event: "session_end", session_id: sid, player_id: pid, platform, region, props: { duration_sec: 600 + Math.round(Math.random() * 1500) } });
    ingestForGame(game.id, batch, null, "simulator");
  },
};

/* Demo sign-in: the admin portal's staff session wins, else the client portal's. */
function currentSession() {
  for (const portal of ["staff", "client"]) {
    try {
      const v = JSON.parse(localStorage.getItem(SESSION_KEY + "." + portal) || "null");
      if (v) return v;
    } catch (e) { /* no storage */ }
  }
  return demoSession;
}
/* Tests (and only tests) set this when there is no localStorage. */
let demoSession = null;
export function setDemoSessionForTests(s) { demoSession = s; }

function canShare(campaignId) {
  const c = load().campaigns.find(x => x.id === campaignId);
  const who = currentSession();
  const ok = c && who && (who.kind === "staff" || (who.kind === "client" && who.client_id === c.client_id && c.status === "active"));
  if (!ok) throw new Error("Not allowed to share this campaign");
  return c;
}

async function sharedCampaign(token) {
  const s = load();
  const hash = await sha256(String(token || ""));
  const link = s.share_links.find(l => l.token_hash === hash);
  if (!link || shareStatus(link) !== "active") return null;
  const campaign = s.campaigns.find(c => c.id === link.campaign_id);
  if (!campaign || campaign.status !== "active") return null;
  return { link, campaign };
}
async function sharedOrThrow(token) {
  const hit = await sharedCampaign(token);
  if (!hit) throw new Error("This link isn't active");
  return hit;
}

async function keyFor(apiKey) {
  const s = load();
  const raw = String(apiKey || "").trim();
  const err = (msg) => { const e = new Error(msg); e.status = 401; return e; };
  if (!/^msk_[0-9a-f]{40}$/.test(raw)) throw err("Missing or malformed API key. Send it in the x-api-key header.");
  const hash = await sha256(raw);
  const key = s.api_keys.find(k => k.hash === hash && !k.revoked_at);
  if (!key) throw err("Invalid or revoked API key");
  return key;
}

function ingestForGame(gameId, events, key, source = "sdk") {
  const s = load();
  const placements = s.placements.filter(p => p.game_id === gameId);
  const { accepted, rejected, duplicates } = validateBatch(events, placements);
  if (rejected.length === 1 && rejected[0].index === -1) {
    const e = new Error(rejected[0].reason);
    e.status = /At most/.test(rejected[0].reason) ? 413 : 400;
    throw e;
  }
  const map = s.live_rollups[gameId] || (s.live_rollups[gameId] = {});
  const seen = s.seen_event_ids[gameId] || (s.seen_event_ids[gameId] = []);
  const seenSet = new Set(seen);
  for (const ev of accepted) {
    if (ev.event_id) {
      if (seenSet.has(ev.event_id)) continue; // already stored: a retried batch
      seenSet.add(ev.event_id);
      seen.push(ev.event_id);
    }
    applyEventToRollups(map, ev);
    if (ev.type === "progression" || ev.type === "custom") countNamedEvent(s, gameId, ev);
    s.events.push({ id: uid("e"), game_id: gameId, source, ...ev });
  }
  if (seen.length > MAX_SEEN_IDS) s.seen_event_ids[gameId] = seen.slice(-MAX_SEEN_IDS);
  if (s.events.length > MAX_EVENTS) s.events = s.events.slice(-MAX_EVENTS);
  if (key) {
    const k = s.api_keys.find(x => x.id === key.id);
    if (k) k.last_used_at = now();
  }
  save();
  return { ok: true, accepted: accepted.length + duplicates, duplicates, rejected };
}

function countNamedEvent(s, gameId, ev) {
  const day = ev.ts.slice(0, 10);
  const byDay = s.event_breakdown[gameId] || (s.event_breakdown[gameId] = {});
  const entries = byDay[day] || (byDay[day] = {});
  const status = ev.type === "progression" ? ev.props.status : null;
  const k = [ev.type, ev.name, status || ""].join("|");
  const row = entries[k] || (entries[k] = { type: ev.type, name: ev.name, status, events: 0, players: [], last_at: null });
  row.events += 1;
  const who = ev.player_id || ev.session_id;
  if (row.players.length < MAX_BREAKDOWN_PLAYERS && !row.players.includes(who)) row.players.push(who);
  if (!row.last_at || ev.ts > row.last_at) row.last_at = ev.ts;
  // keep 60 days
  const cutoff = addDays(isoDay(), -60);
  for (const d of Object.keys(byDay)) if (d < cutoff) delete byDay[d];
}
