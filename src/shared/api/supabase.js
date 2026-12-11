/* Supabase backend. Same interface as demo.js; row-level security in
   supabase/migrations decides what staff and client users can see. */
import { createClient } from "@supabase/supabase-js";
import { toMelaGame } from "../catalog.js";
import { PLATFORMS, labelOf } from "../schema.js";
import { diffLinks } from "../partners.js";

export function createSupabaseApi(url, anonKey) {
  const sb = createClient(url, anonKey, { auth: { persistSession: true, detectSessionInUrl: true } });
  const listeners = new Set();
  const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
  const notify = () => listeners.forEach(fn => { try { fn(); } catch (e) {} });

  async function sessionInfo() {
    const { data } = await sb.auth.getSession();
    const user = data.session?.user;
    if (!user) return null;
    const email = user.email;
    const { data: staff } = await sb.from("staff").select("email,name,role").ilike("email", email).maybeSingle();
    if (staff) return { kind: "staff", email, name: staff.name || email };
    const { data: cu } = await sb.from("client_users").select("client_id, clients(name)").ilike("email", email).limit(1).maybeSingle();
    if (cu) return { kind: "client", client_id: cu.client_id, email, name: cu.clients?.name || email };
    return { kind: "none", email, name: email };
  }

  sb.auth.onAuthStateChange(() => notify());

  const api = {
    mode: "supabase",
    capabilities: { simulate: false, reset: false },
    ingestUrl: url.replace(/\/$/, "") + "/functions/v1/ingest",
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    async getSession() { return sessionInfo(); },
    async signInWithEmail(email, redirectTo) {
      ok(await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo || window.location.href } }));
      return { sent: true };
    },
    async signInAsStaff() { throw new Error("Use email sign-in"); },
    async signInAsClient() { throw new Error("Use email sign-in"); },
    async signOut() { await sb.auth.signOut(); notify(); },

    /* Games are the MelaPress catalogue (public.games) plus Mela Scale's settings (public.mela_games). */
    async listGames() {
      const rows = ok(await sb.from("games").select("*, mela_games(*)").order("created_at"));
      return rows.map(r => toMelaGame(r, Array.isArray(r.mela_games) ? r.mela_games[0] : r.mela_games));
    },
    async saveGame(g) {
      // Existing catalogue games: only the title and description are written back to MelaPress.
      // Genre, platforms and status live in mela_games, so the catalogue's own wording is kept.
      const game = g.id
        ? ok(await sb.from("games").update({ title: g.name, description: g.description || null }).eq("id", g.id).select().single())
        : ok(await sb.from("games").insert({
            slug: g.slug, title: g.name, description: g.description || null, category: g.genre || null,
            platforms: (g.platforms || []).map(p => labelOf(PLATFORMS, p)).join(", ") || null, release_status: "In development",
          }).select().single());
      const extra = ok(await sb.from("mela_games").upsert({
        game_id: game.id, abbr: g.abbr || null, hue: g.hue ?? null, studio: g.studio || "Kunta Content", genre: g.genre || null,
        platforms: g.platforms || [], status: g.status || "development", mau: Number(g.mau) || 0, updated_at: new Date().toISOString(),
      }).select().single());
      notify();
      return toMelaGame(game, extra);
    },

    async listPlacements(gameId) {
      let q = sb.from("placements").select("*").order("name");
      if (gameId) q = q.eq("game_id", gameId);
      return ok(await q);
    },
    async savePlacement(p) {
      const { id, ...rest } = p;
      const row = id ? ok(await sb.from("placements").update(rest).eq("id", id).select().single())
                     : ok(await sb.from("placements").insert(rest).select().single());
      notify(); return row;
    },
    async deletePlacement(id) { ok(await sb.from("placements").delete().eq("id", id)); notify(); },

    async listClients() { return ok(await sb.from("clients").select("*").order("name")); },
    async saveClient(c) {
      const { id, ...rest } = c;
      const row = id ? ok(await sb.from("clients").update(rest).eq("id", id).select().single())
                     : ok(await sb.from("clients").insert(rest).select().single());
      notify(); return row;
    },
    async listClientUsers(clientId) {
      let q = sb.from("client_users").select("*").order("created_at");
      if (clientId) q = q.eq("client_id", clientId);
      return ok(await q);
    },
    async addClientUser(clientId, email) {
      const row = ok(await sb.from("client_users").insert({ client_id: clientId, email: email.toLowerCase(), role: "viewer" }).select().single());
      notify(); return row;
    },
    async removeClientUser(id) { ok(await sb.from("client_users").delete().eq("id", id)); notify(); },
    /* Emails someone a one-time sign-in link to the client portal. Supabase creates their
       login on first use; client_users decides what they can see once signed in. */
    async sendSignInLink(email, redirectTo) {
      ok(await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo, shouldCreateUser: true } }));
      return { sent: true };
    },

    /* Games each partner backs (public.partner_games). Partners read their own links; staff edit them. */
    async listPartnerGames(filter = {}) {
      let q = sb.from("partner_games").select("client_id,game_id,created_at");
      if (filter.clientId) q = q.eq("client_id", filter.clientId);
      return ok(await q);
    },
    async setPartnerGames(clientId, gameIds) {
      const current = ok(await sb.from("partner_games").select("game_id").eq("client_id", clientId)).map(r => r.game_id);
      const { add, remove } = diffLinks(current, gameIds);
      if (remove.length) ok(await sb.from("partner_games").delete().eq("client_id", clientId).in("game_id", remove));
      if (add.length) ok(await sb.from("partner_games").insert(add.map(game_id => ({ client_id: clientId, game_id }))));
      notify();
      return ok(await sb.from("partner_games").select("client_id,game_id,created_at").eq("client_id", clientId));
    },

    async listCampaigns(filter = {}) {
      let q = sb.from("campaigns").select("*").order("start_date", { ascending: false });
      if (filter.clientId) q = q.eq("client_id", filter.clientId);
      if (filter.gameId) q = q.eq("game_id", filter.gameId);
      return ok(await q);
    },
    async saveCampaign(c) {
      const { id, ...rest } = c;
      const row = id ? ok(await sb.from("campaigns").update(rest).eq("id", id).select().single())
                     : ok(await sb.from("campaigns").insert(rest).select().single());
      notify(); return row;
    },
    async deleteCampaign(id) { ok(await sb.from("campaigns").delete().eq("id", id)); notify(); },

    /* All keys, or one game's. RLS lets only staff read them; the hash is never selected. */
    async listApiKeys(gameId) {
      let q = sb.from("api_keys").select("id,game_id,label,prefix,created_at,last_used_at,revoked_at").order("created_at");
      if (gameId) q = q.eq("game_id", gameId);
      return ok(await q);
    },
    async createApiKey(gameId, label) {
      const data = ok(await sb.rpc("create_api_key", { p_game: gameId, p_label: label || "Game client" }));
      const rec = Array.isArray(data) ? data[0] : data;
      notify();
      return { key: rec.api_key, record: { id: rec.id, game_id: gameId, label, prefix: rec.api_key.slice(0, 12), created_at: new Date().toISOString(), last_used_at: null, revoked_at: null } };
    },
    async revokeApiKey(id) { ok(await sb.from("api_keys").update({ revoked_at: new Date().toISOString() }).eq("id", id)); notify(); },

    async ingest(apiKey, events) {
      const res = await fetch(api.ingestUrl, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": apiKey },
        body: JSON.stringify({ events }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { const e = new Error(body.error || `Ingest failed (${res.status})`); e.status = res.status; throw e; }
      notify();
      return body;
    },
    /* GET on the ingest endpoint checks a key and lists the game's placement keys. */
    async verifyKey(apiKey) {
      const res = await fetch(api.ingestUrl, { method: "GET", headers: { "x-api-key": apiKey } });
      const body = await res.json().catch(() => ({}));
      if (res.status === 405) {
        /* The version 1 ingest function only takes POST. */
        const e = new Error("The deployed ingest endpoint is the older version, which can't check keys yet. Send a test event instead.");
        e.status = 405; throw e;
      }
      if (!res.ok || !body.ok) { const e = new Error(body.error || `Key check failed (${res.status})`); e.status = res.status; throw e; }
      return body;
    },

    /* "*" so event names show once 0004 adds the name column, and nothing breaks before it. */
    async listEvents({ gameId, limit = 50 } = {}) {
      let q = sb.from("events").select("*").order("ts", { ascending: false }).limit(limit);
      if (gameId) q = q.eq("game_id", gameId);
      return ok(await q);
    },

    async getRollups({ gameId, from, to }) {
      return ok(await sb.rpc("rollup_daily", { p_game: gameId, p_from: from, p_to: to })) || [];
    },
    async getReach({ gameId, placementIds, from, to }) {
      const n = ok(await sb.rpc("unique_reach", { p_game: gameId, p_placements: placementIds, p_from: from, p_to: to }));
      return Number(n) || 0;
    },
    async ingestHealth() {
      return ok(await sb.rpc("ingest_health")) || [];
    },
    /* Progression and custom events (migration 0004). Returns null when the function isn't there yet. */
    async getEventBreakdown({ gameId, from, to }) {
      const { data, error } = await sb.rpc("event_breakdown", { p_game: gameId, p_from: from, p_to: to });
      if (error) {
        if (error.code === "PGRST202" || /event_breakdown/.test(error.message || "")) return null;
        throw new Error(error.message);
      }
      return (data || []).map(r => ({ ...r, events: Number(r.events) || 0, players: Number(r.players) || 0 }));
    },

    /* Read-only share links (supabase/migrations/0002_campaign_share_links.sql). */
    async listShareLinks(campaignId) {
      return ok(await sb.from("campaign_share_links")
        .select("id,campaign_id,label,prefix,created_by,created_at,expires_at,revoked_at,last_viewed_at,view_count")
        .eq("campaign_id", campaignId).order("created_at", { ascending: false }));
    },
    async createShareLink(campaignId, { label, expiresAt } = {}) {
      const data = ok(await sb.rpc("create_share_link", { p_campaign: campaignId, p_label: label || null, p_expires_at: expiresAt || null }));
      const rec = Array.isArray(data) ? data[0] : data;
      notify();
      return { token: rec.token, record: { id: rec.id, campaign_id: campaignId, label: (label || "").trim() || "Shared link", prefix: rec.prefix,
        created_at: rec.created_at, expires_at: expiresAt || null, revoked_at: null, last_viewed_at: null, view_count: 0 } };
    },
    async revokeShareLink(id) { ok(await sb.rpc("revoke_share_link", { p_id: id })); notify(); },

    /* Token-only reads for the share page; they work signed out (anon). */
    async getSharedCampaign(token) {
      const data = ok(await sb.rpc("shared_campaign", { p_token: token }));
      if (!data) return null;
      const { mela_games, ...game } = data.game;
      return { ...data, game: toMelaGame(game, mela_games) };
    },
    async getSharedRollups(token, from, to) {
      return ok(await sb.rpc("shared_rollups", { p_token: token, p_from: from, p_to: to })) || [];
    },
    async getSharedReach(token, from, to) {
      return Number(ok(await sb.rpc("shared_reach", { p_token: token, p_from: from, p_to: to }))) || 0;
    },
    async getSharedEvents(token, limit = 60) {
      return ok(await sb.rpc("shared_events", { p_token: token, p_limit: limit })) || [];
    },
  };
  return api;
}
