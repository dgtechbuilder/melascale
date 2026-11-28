/* Make and revoke read-only links to a campaign's results page. Used by the client portal
   (share dialog) and the admin portal (campaign page). Styles: .share-* in shared/styles.css. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { EXPIRY_CHOICES, expiryFor, shareStatus, shareUrl } from "./share.js";
import { fmtDate, timeAgo } from "./format.js";

export function ShareLinksPanel({ api, campaign, demo }) {
  const [links, setLinks] = useState(null);
  const [error, setError] = useState(null);
  const [label, setLabel] = useState("");
  const [expiry, setExpiry] = useState("never");
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(null); // { id, url } for the link just made: shown once
  const [confirming, setConfirming] = useState(null);
  const draft = campaign.status === "draft";

  const load = useCallback(() => api.listShareLinks(campaign.id).then(setLinks).catch(e => setError(e.message)), [api, campaign.id]);
  useEffect(() => { load(); }, [load]);

  const create = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const { token, record } = await api.createShareLink(campaign.id, { label, expiresAt: expiryFor(expiry, campaign) });
      setFresh({ id: record.id, url: shareUrl(token) });
      setLabel("");
      await load();
    } catch (x) { setError(x.message); }
    setBusy(false);
  };
  const revoke = async (id) => {
    setError(null);
    try {
      await api.revokeShareLink(id);
      if (fresh && fresh.id === id) setFresh(null);
      setConfirming(null);
      await load();
    } catch (x) { setError(x.message); }
  };

  const active = (links || []).filter(l => shareStatus(l) === "active");
  const inactive = (links || []).filter(l => shareStatus(l) !== "active");

  return (
    <div className="share-panel">
      <p className="share-lede">
        Anyone with a link can view this campaign's results without signing in. They can't change anything,
        and they can't see your other campaigns. Turn a link off at any time.
      </p>

      {draft ? (
        <div className="share-note">This campaign is a draft. Make it active to share it.</div>
      ) : (
        <form className="share-form" onSubmit={create}>
          <label className="share-field">
            <span>Who is it for? <em>(optional)</em></span>
            <input value={label} onChange={e => setLabel(e.target.value)} maxLength={80} placeholder="e.g. Board update, Agency team" />
          </label>
          <label className="share-field share-field-narrow">
            <span>Link expires</span>
            <select value={expiry} onChange={e => setExpiry(e.target.value)}>
              {EXPIRY_CHOICES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <button type="submit" className="share-btn share-btn-primary" disabled={busy}>{busy ? "Creating…" : "Create link"}</button>
        </form>
      )}

      {fresh && <FreshLink url={fresh.url} />}
      {error && <div className="share-error" role="alert">{error}</div>}
      {demo && <div className="share-note">Demo mode keeps data in this browser, so a demo link opens only in this browser.</div>}

      <div className="share-list" aria-live="polite">
        <div className="share-list-head mono">Active links · {active.length}</div>
        {links === null ? <div className="share-empty">Loading…</div>
          : !active.length ? <div className="share-empty">No active links.</div>
          : active.map(l => (
            <LinkRow key={l.id} link={l}
              action={confirming === l.id
                ? <span className="share-confirm">Turn off this link?
                    <button type="button" className="share-btn share-btn-danger" onClick={() => revoke(l.id)}>Turn off</button>
                    <button type="button" className="share-btn" onClick={() => setConfirming(null)}>Keep</button>
                  </span>
                : <button type="button" className="share-btn share-btn-danger" onClick={() => setConfirming(l.id)}>Revoke</button>} />
          ))}
        {inactive.length > 0 && (
          <details className="share-old">
            <summary>Revoked and expired · {inactive.length}</summary>
            {inactive.map(l => <LinkRow key={l.id} link={l} />)}
          </details>
        )}
      </div>
    </div>
  );
}

function FreshLink({ url }) {
  const [copied, setCopied] = useState(false);
  const ref = useRef(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1600); }
    catch (e) { ref.current && ref.current.select(); }
  };
  return (
    <div className="share-fresh">
      <div className="share-fresh-title">Link ready. Copy it now: for security it is only shown once.</div>
      <div className="share-fresh-row">
        <input ref={ref} readOnly value={url} onFocus={e => e.target.select()} aria-label="Share link" className="mono" />
        <button type="button" className="share-btn share-btn-primary" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
        <a className="share-btn" href={url} target="_blank" rel="noopener noreferrer">Open ↗</a>
      </div>
    </div>
  );
}

function LinkRow({ link, action }) {
  const st = shareStatus(link);
  const expires = link.expires_at ? (st === "expired" ? `expired ${fmtDate(link.expires_at.slice(0, 10))}` : `expires ${fmtDate(link.expires_at.slice(0, 10))}`) : "never expires";
  return (
    <div className={`share-row share-row-${st}`}>
      <div className="share-row-main">
        <div className="share-row-title">{link.label} <span className="mono share-prefix">{link.prefix}…</span></div>
        <div className="share-row-meta">
          Made {fmtDate(link.created_at.slice(0, 10))}{link.created_by ? ` by ${link.created_by}` : ""} · {st === "revoked" ? `revoked ${fmtDate(link.revoked_at.slice(0, 10))}` : expires}
          {" · "}{link.view_count ? `${link.view_count} view${link.view_count === 1 ? "" : "s"}, last ${timeAgo(link.last_viewed_at)}` : "not opened yet"}
        </div>
      </div>
      {action}
    </div>
  );
}
