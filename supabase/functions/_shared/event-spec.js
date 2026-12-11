/* Mela Scale ingest API v1: the one definition of what a game may send.
   Used by the `ingest` edge function (Deno), the demo backend and the admin portal (browser),
   and the unit tests (Node). Plain JavaScript with no imports so all three can load it. */

export const API_VERSION = "1.1";
export const MAX_BATCH = 500;
export const MAX_BODY_BYTES = 1_000_000;
export const MAX_PROPS_BYTES = 4096;
export const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

/* placement: "required" | "optional" (validated when given). */
export const EVENT_SPEC = {
  session_start: { placement: "optional" },
  session_end: { placement: "optional" },
  impression: { placement: "required" },
  viewable: { placement: "required" },
  interaction: { placement: "required" },
  click: { placement: "required" },
  conversion: { placement: "optional" },
  progression: { placement: "optional" },
  custom: { placement: "optional" },
};
export const EVENT_IDS = Object.keys(EVENT_SPEC);
export const PROGRESSION_STATUSES = ["start", "complete", "fail"];
export const PLATFORM_IDS = ["mobile", "webgl", "pc", "console"];
export const REGION_IDS = ["na", "emea", "apac", "latam"];

export const EVENT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;

function jsonBytes(v) {
  try { return new TextEncoder().encode(JSON.stringify(v)).length; } catch (e) { return Infinity; }
}

/**
 * Validate one request's events for one game.
 * @param {unknown} events   the request body's `events`
 * @param {Map<string,string>|Record<string,string>} placementIdsByKey  placement key → placement id
 * @param {number} [nowMs]
 * @returns {{ rows: object[], rejected: {index:number, reason:string}[], duplicates: number }}
 *   rows have the events-table shape minus game_id and source. Repeated event_ids inside the
 *   batch keep the first copy and count in `duplicates` (they are not errors).
 */
export function validateEvents(events, placementIdsByKey, nowMs = Date.now()) {
  const rows = [];
  const rejected = [];
  let duplicates = 0;
  const lookup = placementIdsByKey instanceof Map
    ? (k) => placementIdsByKey.get(k)
    : (k) => (Object.prototype.hasOwnProperty.call(placementIdsByKey || {}, k) ? placementIdsByKey[k] : undefined);
  const seen = new Set();

  events.forEach((e, index) => {
    const fail = (reason) => rejected.push({ index, reason });
    if (!e || typeof e !== "object" || Array.isArray(e)) return fail("Event must be an object");
    const spec = Object.prototype.hasOwnProperty.call(EVENT_SPEC, e.event) ? EVENT_SPEC[e.event] : null;
    if (!spec) return fail(`Unknown event "${e.event}"`);

    let placementId = null;
    if (e.placement != null && e.placement !== "") {
      placementId = lookup(String(e.placement)) ?? null;
      if (!placementId) return fail(`Unknown placement "${e.placement}"`);
    } else if (spec.placement === "required") {
      return fail(`"${e.event}" needs a placement key`);
    }

    if (typeof e.session_id !== "string" || !e.session_id) return fail("session_id is required");

    const platform = e.platform || "unknown";
    if (platform !== "unknown" && !PLATFORM_IDS.includes(platform)) return fail(`Unknown platform "${platform}"`);
    const region = e.region || "unknown";
    if (region !== "unknown" && !REGION_IDS.includes(region)) return fail(`Unknown region "${region}"`);

    let ts = e.ts ? new Date(e.ts) : new Date(nowMs);
    if (Number.isNaN(ts.getTime())) return fail("ts must be an ISO timestamp");
    if (ts.getTime() > nowMs + MAX_FUTURE_SKEW_MS) ts = new Date(nowMs); // clock skew: never accept the future

    let eventId = null;
    if (e.event_id != null && e.event_id !== "") {
      if (typeof e.event_id !== "string" || !EVENT_ID_RE.test(e.event_id)) return fail("event_id must be 8-64 letters, digits, - or _");
      eventId = e.event_id;
    }

    const props = e.props && typeof e.props === "object" && !Array.isArray(e.props) ? e.props : {};
    if (jsonBytes(props) > MAX_PROPS_BYTES) return fail(`props must be at most ${MAX_PROPS_BYTES} bytes of JSON`);

    let name = null;
    if (e.event === "custom") {
      if (typeof e.name !== "string" || !NAME_RE.test(e.name)) return fail('custom events need a "name": 1-64 letters, digits, _ . : or -, starting with a letter or digit');
      name = e.name;
    } else if (e.event === "progression") {
      if (!PROGRESSION_STATUSES.includes(props.status)) return fail('progression needs props.status: "start", "complete" or "fail"');
      const level = typeof props.level === "number" && Number.isFinite(props.level) ? String(props.level) : props.level;
      if (typeof level !== "string" || !level.trim() || level.length > 64) return fail("progression needs props.level (1-64 characters)");
      name = level.trim();
    }

    if (eventId) {
      if (seen.has(eventId)) { duplicates += 1; return; }
      seen.add(eventId);
    }

    rows.push({
      event_id: eventId,
      type: e.event,
      name,
      placement_id: placementId,
      session_id: e.session_id.slice(0, 128),
      player_id: e.player_id != null && e.player_id !== "" ? String(e.player_id).slice(0, 128) : null,
      platform,
      region,
      ts: ts.toISOString(),
      props,
    });
  });
  return { rows, rejected, duplicates };
}

/* Body-level checks shared by the edge function and the demo backend.
   Returns an error { status, error } or null when `events` is a usable array. */
export function checkBatch(events) {
  if (!Array.isArray(events)) return { status: 400, error: "Body must be { events: [...] }" };
  if (events.length > MAX_BATCH) return { status: 413, error: `At most ${MAX_BATCH} events per request` };
  return null;
}
