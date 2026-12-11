/* The ingest API's request handling, kept free of Deno and Supabase specifics so the unit tests
   run it in Node with an in-memory store. supabase/functions/ingest/index.ts wires it to the database.

     GET  /functions/v1/ingest          x-api-key: msk_…   → check a key: { ok, api_version, game, placements }
     POST /functions/v1/ingest          x-api-key: msk_…   { "events": [ … ] }
                                                           → { ok, accepted, duplicates, rejected }
   The key may also go in ?key=msk_… (navigator.sendBeacon can't set headers). */
import { API_VERSION, MAX_BODY_BYTES, checkBatch, validateEvents } from "./event-spec.js";

export const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-api-key",
  "access-control-max-age": "86400",
};

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "content-type": "application/json" } });

export async function sha256hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * @param {object} store
 * @param {(hash: string) => Promise<{id: string, game_id: string} | null>} store.findKey  active (not revoked) key by sha256 hex
 * @param {(gameId: string) => Promise<{id: string, key: string}[]>} store.listPlacements
 * @param {(gameId: string) => Promise<{id: string, title: string} | null>} store.getGame
 * @param {(rows: Record<string, unknown>[]) => Promise<void>} store.insertEvents  must ignore rows whose (game_id, event_id) already exists
 * @param {(keyId: string) => Promise<void>} store.touchKey
 * @param {() => number} [now]
 */
export function createIngestHandler(store, now = () => Date.now()) {
  return async function handle(req) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
    if (req.method !== "POST" && req.method !== "GET") return json(405, { ok: false, error: "Use POST to send events, or GET to check a key" });

    const url = new URL(req.url);
    const apiKey = (req.headers.get("x-api-key") || url.searchParams.get("key") || "").trim();
    if (!/^msk_[0-9a-f]{40}$/.test(apiKey)) return json(401, { ok: false, error: "Missing or malformed API key. Send it in the x-api-key header." });

    let key;
    try { key = await store.findKey(await sha256hex(apiKey)); }
    catch (e) { return json(500, { ok: false, error: "Key lookup failed. Try again." }); }
    if (!key) return json(401, { ok: false, error: "Invalid or revoked API key" });

    let placements;
    try { placements = await store.listPlacements(key.game_id); }
    catch (e) { return json(500, { ok: false, error: "Placement lookup failed. Try again." }); }

    if (req.method === "GET") {
      let game = null;
      try { game = await store.getGame(key.game_id); } catch (e) { /* key check still answers */ }
      return json(200, {
        ok: true,
        api_version: API_VERSION,
        game: { id: key.game_id, title: game ? game.title : null },
        placements: placements.map((p) => p.key).sort(),
      });
    }

    const raw = await req.text();
    if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return json(413, { ok: false, error: "Body too large (max 1 MB). Send smaller batches." });
    let body;
    try { body = JSON.parse(raw); } catch (e) { return json(400, { ok: false, error: "Body must be JSON: { \"events\": [...] }" }); }
    const bad = checkBatch(body && typeof body === "object" ? body.events : undefined);
    if (bad) return json(bad.status, { ok: false, error: bad.error });

    const byKey = new Map(placements.map((p) => [p.key, p.id]));
    const { rows, rejected, duplicates } = validateEvents(body.events, byKey, now());

    if (rows.length) {
      try {
        await store.insertEvents(rows.map((r) => ({ ...r, game_id: key.game_id, source: "sdk" })));
      } catch (e) {
        return json(500, { ok: false, error: "Could not store events. Retry the same batch; event_ids make retries safe." });
      }
    }
    try { await store.touchKey(key.id); } catch (e) { /* not worth failing the request */ }
    return json(200, { ok: true, accepted: rows.length + duplicates, duplicates, rejected });
  };
}
