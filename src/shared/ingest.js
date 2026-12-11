/* Event validation for the demo backend. The rules are the ingest API's own
   (supabase/functions/_shared/event-spec.js), so demo mode and the live edge function
   accept and reject exactly the same events. */
import { MAX_BATCH, checkBatch, validateEvents } from "../../supabase/functions/_shared/event-spec.js";

export { MAX_BATCH };

/**
 * Validate a batch for one game.
 * @param {object[]} events  raw events from a game client
 * @param {object[]} placements  the game's placements (matched by `key`)
 * @returns {{ accepted: object[], rejected: {index:number, reason:string}[], duplicates: number }}
 */
export function validateBatch(events, placements) {
  const bad = checkBatch(events);
  if (bad) return { accepted: [], rejected: [{ index: -1, reason: bad.error }], duplicates: 0 };
  const byKey = new Map(placements.map(p => [p.key, p.id]));
  const { rows, rejected, duplicates } = validateEvents(events, byKey);
  return { accepted: rows, rejected, duplicates };
}
