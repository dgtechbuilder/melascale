/* "Games you back": what a partner sees for every Kunta Content game it backs.
   Game-level play only (sessions, players, play time, platforms, regions). Placement numbers
   stay with each brand's own campaign view. */
import React, { useCallback, useEffect, useState } from "react";
import { api, isDemo } from "../shared/api/index.js";
import { buildBackedGameView, backedTotals } from "../shared/partners.js";
import { addDays, fmtDate, fmtDelta, fmtNum, initials, timeAgo } from "../shared/format.js";
import { GAME_STATUSES, PLATFORMS, labelOf } from "../shared/schema.js";
import { Sparkline } from "../shared/charts.jsx";
import { useClient } from "./context.js";

const DAYS = 30;
const REFRESH_MS = 30_000;

function useTheme() {
  const [dark, setDark] = useState(() => {
    const set = document.documentElement.getAttribute("data-theme");
    if (set === "dark" || set === "light") return set === "dark";
    try { return window.matchMedia("(prefers-color-scheme: dark)").matches; } catch (e) { return false; }
  });
  useEffect(() => { document.documentElement.setAttribute("data-theme", dark ? "dark" : "light"); }, [dark]);
  return [dark, setDark];
}

export function PartnerHome() {
  const ctx = useClient();
  const { client, games, backed, campaigns, today } = ctx;
  const [dark, setDark] = useTheme();
  const [views, setViews] = useState(null);
  const [error, setError] = useState(null);
  const from = addDays(today, -(DAYS - 1));

  const load = useCallback(async () => {
    const mine = backed.map(id => games.find(g => g.id === id)).filter(Boolean);
    const health = await api.ingestHealth().catch(() => []);
    const out = await Promise.all(mine.map(async game => {
      const [rows, prevRows] = await Promise.all([
        api.getRollups({ gameId: game.id, from, to: today }),
        api.getRollups({ gameId: game.id, from: addDays(from, -DAYS), to: addDays(from, -1) }),
      ]);
      return buildBackedGameView({
        game, rows, prevRows, from, days: DAYS,
        health: health.find(h => h.game_id === game.id) || null,
        campaigns: campaigns.filter(c => c.game_id === game.id),
      });
    }));
    // Games with play first, then the ones still waiting for data.
    setViews(out.sort((a, b) => (b.hasData - a.hasData) || a.game.name.localeCompare(b.game.name)));
    setError(null);
  }, [backed, games, campaigns, from, today]);

  useEffect(() => {
    let alive = true;
    const run = () => load().catch(e => alive && setError(e.message));
    run();
    const t = setInterval(run, REFRESH_MS);
    const off = api.subscribe(run);
    return () => { alive = false; clearInterval(t); off(); };
  }, [load]);

  const totals = views ? backedTotals(views) : null;
  return (
    <div className="pg">
      <header className="pg-top">
        <div className="pg-brand">
          <div className="pg-logo" aria-hidden="true"><span /></div>
          <div>
            <div style={{ fontWeight: 600, fontSize: 15, letterSpacing: "-0.02em" }}>Mela Scale</div>
            <div className="mono pg-eyebrow">Partner portal</div>
          </div>
        </div>
        <div className="pg-actions">
          {campaigns.length > 0 && (
            <button type="button" className="pg-btn" onClick={() => ctx.showCampaigns()}>Campaign analytics →</button>
          )}
          <button type="button" className="pg-btn" onClick={() => setDark(!dark)}>{dark ? "Light mode" : "Dark mode"}</button>
          <div className="pg-user">
            <span className="pg-avatar" aria-hidden="true">{ctx.userInitials}</span>
            <span className="pg-user-text">
              <span style={{ display: "block", fontWeight: 600, fontSize: 12.5 }}>{client.name}</span>
              <span style={{ display: "block", fontSize: 11, color: "var(--ink-3)" }}>{ctx.session.email}</span>
            </span>
          </div>
          <button type="button" className="pg-btn" onClick={ctx.signOut}>Sign out</button>
        </div>
      </header>

      <main className="pg-main">
        <div>
          <div className="mono pg-eyebrow">Games you back</div>
          <h1 className="pg-h1">{client.name}</h1>
          <div style={{ color: "var(--ink-2)", fontSize: 13.5 }}>
            Play across the {backed.length} Kunta Content game{backed.length === 1 ? "" : "s"} {client.name} backs · last {DAYS} days, {fmtDate(from)} – {fmtDate(today)}
            {isDemo && <span className="pg-demo">Demo data</span>}
          </div>
        </div>

        {error && <div className="pg-note" role="alert">Couldn't load game analytics: {error}</div>}

        {totals && (
          <>
            <section className="pg-kpis" aria-label="Totals across your games">
              <Kpi label="Sessions" value={fmtNum(totals.sessions)} />
              <Kpi label="Players" value={fmtNum(totals.players)} sub="summed per game" />
              <Kpi label="Hours played" value={fmtNum(totals.playHours)} />
              <Kpi label="Avg. session" value={totals.sessions ? totals.avgSession.toFixed(1) : "—"} unit={totals.sessions ? "min" : ""} />
            </section>
            {totals.live === 0 && (
              <div className="pg-note">None of your games is sending analytics yet. Numbers appear here as soon as the first player session comes in.</div>
            )}
          </>
        )}

        {!views && !error && <div style={{ color: "var(--ink-3)" }}>Loading your games…</div>}
        {views && (
          <section className="pg-grid">
            {views.map(v => <GameCard key={v.game.id} v={v} partnerName={client.name} onCampaign={id => ctx.showCampaigns(id)} />)}
          </section>
        )}

        <p className="pg-foot">
          You see play across each whole game. Placement and ad numbers belong to each brand's own campaigns and aren't shown here.
          Missing a game? Ask your Kunta Content contact to link it to {client.name}.
        </p>
      </main>
    </div>
  );
}

function Kpi({ label, value, unit, sub }) {
  return (
    <div className="card pg-kpi">
      <div className="mono pg-eyebrow">{label}</div>
      <div className="tnum" style={{ fontSize: 26, fontWeight: 500, letterSpacing: "-0.02em", marginTop: 4 }}>
        {value}{unit && <span style={{ fontSize: 13, color: "var(--ink-3)", marginLeft: 4 }}>{unit}</span>}
      </div>
      {sub && <div style={{ fontSize: 11.5, color: "var(--ink-3)" }}>{sub}</div>}
    </div>
  );
}

function Delta({ d }) {
  if (d == null || !Number.isFinite(d)) return null;
  const up = d >= 0;
  return <span className="mono tnum" style={{ fontSize: 11.5, color: up ? "var(--good)" : "var(--bad)" }}>{fmtDelta(d)}</span>;
}

function GameCard({ v, partnerName, onCampaign }) {
  const g = v.game;
  const others = (g.partners || []).filter(p => p.trim().toLowerCase() !== partnerName.trim().toLowerCase());
  return (
    <article className="card pg-game">
      <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
        <span className="pg-chip" style={{ background: `oklch(0.55 0.14 ${g.hue})` }} aria-hidden="true">{g.abbr || initials(g.name)}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 16, letterSpacing: "-0.01em" }}>{g.name}</h2>
          <div style={{ fontSize: 12, color: "var(--ink-3)" }}>{[g.genre, g.release_status || labelOf(GAME_STATUSES, g.status)].filter(Boolean).join(" · ")}</div>
        </div>
        <span className="pg-status">
          {v.connected ? <span className="live-dot" /> : <span className="pg-dot" />}
          {v.connected ? `Last event ${timeAgo(v.lastEventAt)}` : "No game data yet"}
        </span>
      </div>

      {v.hasData ? (
        <>
          <div className="pg-stats">
            <div><div className="pg-label">Sessions</div><div className="pg-num tnum">{fmtNum(v.sessions)}</div><Delta d={v.sessionsDelta} /></div>
            <div><div className="pg-label">Players</div><div className="pg-num tnum">{fmtNum(v.players)}</div><Delta d={v.playersDelta} /></div>
            <div><div className="pg-label">Avg. session</div><div className="pg-num tnum">{v.avgSession.toFixed(1)}<span style={{ fontSize: 12, color: "var(--ink-3)" }}> min</span></div></div>
          </div>
          <div aria-label={`Daily sessions, last ${v.series.length} days`} role="img"><Sparkline values={v.series} height={44} width={320} stretch /></div>
          <div className="pg-split">
            <ShareList title="Platforms" items={v.platforms} />
            <ShareList title="Regions" items={v.regions} />
          </div>
        </>
      ) : (
        <div className="pg-empty">{g.name} isn't sending analytics yet. Sessions, players and play time show here once it does.</div>
      )}

      <dl className="pg-facts">
        {(g.platforms || []).length > 0 && <Fact label="Platforms">{g.platforms.map(p => labelOf(PLATFORMS, p)).join(", ")}</Fact>}
        {(g.countries || []).length > 0 && <Fact label="Countries">{g.countries.join(", ")}</Fact>}
        {others.length > 0 && <Fact label="Also backed by">{others.join(", ")}</Fact>}
      </dl>

      {v.campaigns.length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <span className="pg-label" style={{ marginRight: 2 }}>Your campaigns</span>
          {v.campaigns.map(c => <button key={c.id} type="button" className="pg-pill" onClick={() => onCampaign(c.id)}>{c.name} →</button>)}
        </div>
      )}
    </article>
  );
}

function Fact({ label, children }) {
  return <div className="pg-fact"><dt className="pg-label">{label}</dt><dd>{children}</dd></div>;
}

function ShareList({ title, items }) {
  return (
    <div>
      <div className="pg-label" style={{ marginBottom: 6 }}>{title}</div>
      {items.slice(0, 4).map(x => (
        <div key={x.id} style={{ marginBottom: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}><span>{x.label}</span><span className="mono tnum" style={{ color: "var(--ink-3)" }}>{Math.round(x.share * 100)}%</span></div>
          <div className="pg-bar"><span style={{ width: `${Math.max(2, x.share * 100)}%` }} /></div>
        </div>
      ))}
    </div>
  );
}
