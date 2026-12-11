// Mela Scale ingest API v1: games POST analytics events here with their API key.
//
//   POST /functions/v1/ingest      x-api-key: msk_…     { "events": [ { "event": "impression", … } ] }
//   GET  /functions/v1/ingest      x-api-key: msk_…     checks the key, lists the game's placement keys
//
// The rules live in ../_shared/event-spec.js and the request handling in ../_shared/ingest-handler.js
// (both shared with the demo backend and the unit tests). This file only connects them to Postgres.
// Needs migration 0004 (events.event_id and events.name). Deploy with
//   supabase functions deploy ingest --no-verify-jwt
// Games have no Supabase login, so JWT checks are off; the API key is the credential.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { createIngestHandler } from "../_shared/ingest-handler.js";

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const fail = (what: string, error: { message: string } | null) => {
  if (error) throw new Error(`${what}: ${error.message}`);
};

const handle = createIngestHandler({
  async findKey(hash: string) {
    const { data, error } = await supabase
      .from("api_keys").select("id, game_id")
      .eq("key_hash", hash).is("revoked_at", null).maybeSingle();
    fail("key lookup", error);
    return data;
  },
  async listPlacements(gameId: string) {
    const { data, error } = await supabase.from("placements").select("id, key").eq("game_id", gameId);
    fail("placements", error);
    return data || [];
  },
  async getGame(gameId: string) {
    const { data, error } = await supabase.from("games").select("id, title").eq("id", gameId).maybeSingle();
    fail("game", error);
    return data;
  },
  async insertEvents(rows: Record<string, unknown>[]) {
    // ON CONFLICT (game_id, event_id) DO NOTHING: a retried batch is stored once.
    // Rows without an event_id never conflict (NULLs are distinct in a unique index).
    const { error } = await supabase.from("events")
      .upsert(rows, { onConflict: "game_id,event_id", ignoreDuplicates: true });
    fail("insert", error);
  },
  async touchKey(keyId: string) {
    await supabase.from("api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", keyId);
  },
});

Deno.serve((req: Request) => handle(req));
