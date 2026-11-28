/* The page a read-only share link opens: one campaign's results, no sign-in, nothing editable.
   It reuses the client dashboard with a "shared" context, which hides the campaign switcher,
   account menu and settings, and shows a read-only badge. */
import React, { useEffect, useState } from "react";
import { api, isDemo } from "../shared/api/index.js";
import { isoDay } from "../shared/format.js";
import { isInactiveLinkError, loadSharedView, tokenFromHash } from "../shared/share.js";
import { applyCampaignView } from "../client/data.jsx";
import { App } from "../client/app.jsx";
import { ClientCtx } from "../client/context.js";
import { BrandMark, Splash, cardWrap, panel } from "../client/session.jsx";

const REFRESH_MS = 60_000;

export function SharedRoot() {
  const [token, setToken] = useState(() => tokenFromHash(window.location.hash));
  useEffect(() => {
    const on = () => setToken(tokenFromHash(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  if (!token) return <LinkProblem />;
  return <SharedCampaign token={token} key={token} />;
}

function SharedCampaign({ token }) {
  const [state, setState] = useState({ status: "loading" });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let alive = true;
    let shared = null;
    let timer = null;
    const run = async () => {
      try {
        const today = isoDay();
        if (!shared) shared = await api.getSharedCampaign(token); // counts one view per page load
        const data = await loadSharedView(api, token, today, shared);
        if (!alive) return;
        applyCampaignView(data.view);
        setState({ status: "ready", data, today });
        setVersion(v => v + 1);
        document.title = `${data.client.name} × ${data.game.name} · Mela Scale`;
      } catch (e) {
        if (!alive) return;
        setState(s => isInactiveLinkError(e) ? { status: "inactive" } : s.status === "ready" ? s : { status: "error", error: e.message });
      }
    };
    run();
    timer = setInterval(run, REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [token]);

  if (state.status === "inactive") return <LinkProblem />;
  if (state.status === "error") return <Splash text={`Couldn't load this campaign: ${state.error}`} />;
  if (state.status === "loading" || version === 0) return <Splash text="Loading campaign results…" />;

  const { data, today } = state;
  const ctx = {
    shared: true,
    session: { name: data.client.name, email: "" },
    client: data.client,
    campaigns: [data.campaign],
    games: [data.game],
    current: data.campaign,
    select: () => {},
    health: data.health,
    today,
    userInitials: "",
  };
  return (
    <ClientCtx.Provider value={ctx}>
      <App dataVersion={version} />
    </ClientCtx.Provider>
  );
}

function LinkProblem() {
  return (
    <div style={cardWrap}>
      <div style={panel}>
        <BrandMark />
        <h1 style={{ fontSize: 20, margin: 0, letterSpacing: "-0.02em" }}>This link isn't working</h1>
        <div style={{ color: "var(--ink-2)", fontSize: 13.5, lineHeight: 1.5 }}>
          It may have been turned off or may have expired, or it was copied incompletely.
          Ask the person who shared it for a new link.
        </div>
        {isDemo && <div style={{ fontSize: 12, color: "var(--ink-3)" }}>This site is running in demo mode, where links open only in the browser that made them.</div>}
      </div>
    </div>
  );
}
