/* Read-only share links for a campaign's results page.
   A link is <site>/share/#<token>. The token sits after "#" so it never reaches a server
   log or a Referer header. Both backends store only a hash of the token.
   No Vite-only globals here, so Node tests can load it. */
import { addDays } from "./format.js";
import { buildCampaignView, campaignWindow } from "./metrics.js";

/* 18 random bytes as URL-safe base64 (24 characters), the same shape the database makes. */
export function newShareToken() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_");
}

export const isShareToken = (t) => typeof t === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(t);

/* The token from a share page URL's hash: "#abc", "#t=abc" or "#/abc". */
export function tokenFromHash(hash) {
  const raw = String(hash || "").replace(/^#\/?/, "").replace(/^t=/, "");
  const t = decodeURIComponent(raw.split("&")[0] || "");
  return isShareToken(t) ? t : null;
}

/* Full link for a token. `from` is the page the link is made on (a portal under the site root). */
export function shareUrl(token, from = (typeof window !== "undefined" ? window.location.href : "http://localhost/client/")) {
  const u = new URL("../share/", from);
  u.search = "";
  u.hash = token;
  return u.toString();
}

export const EXPIRY_CHOICES = [
  { value: "never", label: "Never" },
  { value: "7", label: "In 7 days" },
  { value: "30", label: "In 30 days" },
  { value: "end", label: "When the campaign ends" },
];

/* ISO timestamp a link expires at, or null for never. "end" is the end of the campaign's last
   day (UTC); if that has passed, the link would be dead on arrival, so fall back to 7 days. */
export function expiryFor(choice, campaign, now = new Date()) {
  if (!choice || choice === "never") return null;
  if (choice === "end") {
    const end = new Date(addDays(campaign.end_date, 1) + "T00:00:00Z");
    return end > now ? end.toISOString() : expiryFor("7", campaign, now);
  }
  const days = Number(choice);
  if (!Number.isFinite(days) || days <= 0) return null;
  return new Date(now.getTime() + days * 86_400_000).toISOString();
}

export function shareStatus(link, now = new Date()) {
  if (link.revoked_at) return "revoked";
  if (link.expires_at && new Date(link.expires_at) <= now) return "expired";
  return "active";
}

export class ShareLinkError extends Error {
  constructor(message = "This link isn't active") { super(message); this.name = "ShareLinkError"; }
}

export const isInactiveLinkError = (e) => e instanceof ShareLinkError || /not active|isn't active/i.test(String(e && e.message));

/* Everything the dashboard needs for a shared campaign, through the backend's token-only calls.
   Pass `shared` (from api.getSharedCampaign) on refreshes so they don't count as new views.
   Throws ShareLinkError for an unknown, revoked or expired link. */
export async function loadSharedView(api, token, today, shared = null) {
  if (!shared) shared = await api.getSharedCampaign(token);
  if (!shared) throw new ShareLinkError();
  const { campaign, client, game, placements, link } = shared;
  const win = campaignWindow(campaign, today);
  const [rows, prevRows, reach, prevReach, events] = await Promise.all([
    api.getSharedRollups(token, win.from, win.to),
    api.getSharedRollups(token, win.prevFrom, win.prevTo),
    api.getSharedReach(token, win.curFrom, win.to),
    win.hasPrev ? api.getSharedReach(token, win.prevClipFrom, win.prevTo) : Promise.resolve(null),
    api.getSharedEvents(token, 60),
  ]);
  const view = buildCampaignView({ campaign, client, game, placements, rows, prevRows, reach, prevReach, events, today });
  const todays = rows.filter(r => r.day === today);
  const eventsToday = todays.reduce((a, r) => a + (r.impressions || 0) + (r.viewable || 0) + (r.interactions || 0) + (r.clicks || 0) + (r.conversions || 0) + (r.sessions || 0), 0);
  const health = { game_id: game.id, connected: rows.length > 0 || events.length > 0, last_event_at: events[0] ? events[0].ts : null, events_today: eventsToday };
  return { campaign, client, game, placements, link, view, health };
}
