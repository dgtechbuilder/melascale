import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { newShareToken, isShareToken, tokenFromHash, shareUrl, expiryFor, shareStatus, loadSharedView, isInactiveLinkError, ShareLinkError } from "../src/shared/share.js";
import { demoApi, setDemoSessionForTests } from "../src/shared/api/demo.js";
import { isoDay } from "../src/shared/format.js";

test("tokens are 24 URL-safe characters and unique", () => {
  const a = newShareToken(), b = newShareToken();
  assert.equal(a.length, 24);
  assert.match(a, /^[A-Za-z0-9_-]+$/);
  assert.notEqual(a, b);
  assert.ok(isShareToken(a));
  assert.ok(!isShareToken("short"));
  assert.ok(!isShareToken("has spaces in it and is long"));
});

test("token is read from the hash in any of its forms", () => {
  const t = "AbCdEfGhIjKlMnOpQrStUvWx";
  assert.equal(tokenFromHash("#" + t), t);
  assert.equal(tokenFromHash("#t=" + t), t);
  assert.equal(tokenFromHash("#/" + t), t);
  assert.equal(tokenFromHash("#t=" + t + "&x=1"), t);
  assert.equal(tokenFromHash(""), null);
  assert.equal(tokenFromHash("#nope"), null);
});

test("share URL points at /share/ next to the portal, token after #", () => {
  const t = "AbCdEfGhIjKlMnOpQrStUvWx";
  assert.equal(shareUrl(t, "https://dgtechbuilder.github.io/melascale/client/"), `https://dgtechbuilder.github.io/melascale/share/#${t}`);
  assert.equal(shareUrl(t, "https://dgtechbuilder.github.io/melascale/admin/?x=1#/campaigns/abc"), `https://dgtechbuilder.github.io/melascale/share/#${t}`);
  assert.equal(shareUrl(t, "http://localhost:5173/client/"), `http://localhost:5173/share/#${t}`);
});

test("expiry choices", () => {
  const now = new Date("2026-11-28T12:00:00Z");
  const c = { end_date: "2026-12-20" };
  assert.equal(expiryFor("never", c, now), null);
  assert.equal(expiryFor("7", c, now), "2026-12-05T12:00:00.000Z");
  assert.equal(expiryFor("30", c, now), "2026-12-28T12:00:00.000Z");
  assert.equal(expiryFor("end", c, now), "2026-12-21T00:00:00.000Z");
  // A finished campaign: "when it ends" would already be past, so it falls back to 7 days.
  assert.equal(expiryFor("end", { end_date: "2026-11-01" }, now), "2026-12-05T12:00:00.000Z");
});

test("link status", () => {
  const now = new Date("2026-11-28T12:00:00Z");
  assert.equal(shareStatus({ revoked_at: null, expires_at: null }, now), "active");
  assert.equal(shareStatus({ revoked_at: null, expires_at: "2026-11-29T00:00:00Z" }, now), "active");
  assert.equal(shareStatus({ revoked_at: null, expires_at: "2026-11-28T11:00:00Z" }, now), "expired");
  assert.equal(shareStatus({ revoked_at: "2026-11-27T00:00:00Z", expires_at: null }, now), "revoked");
});

/* The demo backend follows the same rules as supabase/migrations/0002 (checked there against Postgres). */
beforeEach(async () => { setDemoSessionForTests(null); await demoApi.reset(); });

const asClient = (client_id) => setDemoSessionForTests({ kind: "client", client_id, email: "x@client.example", name: "Client" });
const asStaff = () => setDemoSessionForTests({ kind: "staff", email: "admin@kuntacontent.example", name: "Admin" });

test("a client shares its own campaign; anyone with the link sees it read-only", async () => {
  asClient("c_hellotractor");
  const { token, record } = await demoApi.createShareLink("cmp_ht_lima", { label: "Board" });
  assert.equal(record.label, "Board");
  assert.equal(record.prefix, token.slice(0, 6));
  assert.equal(record.token_hash, undefined, "the hash never leaves the backend");
  assert.equal((await demoApi.listShareLinks("cmp_ht_lima")).length, 1);

  setDemoSessionForTests(null); // the viewer is signed out
  const today = isoDay();
  const data = await loadSharedView(demoApi, token, today);
  assert.equal(data.client.name, "Hello Tractor");
  assert.equal(data.campaign.id, "cmp_ht_lima");
  assert.deepEqual(data.placements.map(p => p.id).sort(), ["p_lima_silo", "p_lima_square", "p_lima_tractor", "p_lima_tutorial"]);
  assert.equal(data.view.CAMPAIGN.brand, "Hello Tractor");
  assert.ok(data.view.totals.impressions > 0);

  // Only this campaign's placements (plus game-level session rows) come back.
  const rows = await demoApi.getSharedRollups(token, today, today);
  const allowed = new Set(data.campaign.placement_ids);
  assert.ok(rows.every(r => !r.placement_id || allowed.has(r.placement_id)));
  assert.ok(rows.some(r => !r.placement_id));

  asClient("c_hellotractor");
  const [link] = await demoApi.listShareLinks("cmp_ht_lima");
  assert.equal(link.view_count, 1);
});

test("a client can't share or see links for another client's campaign", async () => {
  asClient("c_hellotractor");
  await assert.rejects(demoApi.createShareLink("cmp_nw_lima"), /Not allowed/);
  await assert.rejects(demoApi.listShareLinks("cmp_nw_lima"), /Not allowed/);
  asStaff();
  const { record } = await demoApi.createShareLink("cmp_nw_lima");
  asClient("c_hellotractor");
  await assert.rejects(demoApi.revokeShareLink(record.id), /Not allowed/);
});

test("signed-out visitors can't make links", async () => {
  await assert.rejects(demoApi.createShareLink("cmp_ht_lima"), /Not allowed/);
});

test("revoked, expired and draft-campaign links stop working", async () => {
  asStaff();
  const a = await demoApi.createShareLink("cmp_ht_lima");
  await demoApi.revokeShareLink(a.record.id);
  assert.equal(await demoApi.getSharedCampaign(a.token), null);
  await assert.rejects(demoApi.getSharedRollups(a.token, isoDay(), isoDay()), /isn't active/);
  await assert.rejects(loadSharedView(demoApi, a.token, isoDay()), ShareLinkError);

  const b = await demoApi.createShareLink("cmp_ht_lima", { expiresAt: new Date(Date.now() + 1000).toISOString() });
  assert.ok(await demoApi.getSharedCampaign(b.token));
  await new Promise(r => setTimeout(r, 1100));
  assert.equal(await demoApi.getSharedCampaign(b.token), null);

  const c = await demoApi.createShareLink("cmp_ht_lima");
  const [cmp] = await demoApi.listCampaigns({ clientId: "c_hellotractor" });
  await demoApi.saveCampaign({ ...cmp, status: "draft" });
  assert.equal(await demoApi.getSharedCampaign(c.token), null);
  await assert.rejects(demoApi.createShareLink("cmp_ht_lima"), /Draft/);
  await demoApi.saveCampaign({ ...cmp, status: "active" });
  assert.ok(await demoApi.getSharedCampaign(c.token), "turning the campaign back on restores its links");
});

test("past expiry dates and unknown tokens are refused", async () => {
  asStaff();
  await assert.rejects(demoApi.createShareLink("cmp_ht_lima", { expiresAt: "2020-01-01T00:00:00Z" }), /past/);
  assert.equal(await demoApi.getSharedCampaign("AbCdEfGhIjKlMnOpQrStUvWx"), null);
  assert.ok(isInactiveLinkError(new Error("This link is not active")));
  assert.ok(!isInactiveLinkError(new Error("Failed to fetch")));
});
