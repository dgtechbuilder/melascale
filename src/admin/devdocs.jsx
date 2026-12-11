/* Settings → Developer docs: how a game team connects a game to Mela Scale, with code for each
   engine filled in with the chosen game's endpoint, key and placement keys. */
import React, { useEffect, useMemo, useState } from "react";
import { api, isDemo } from "../shared/api/index.js";
import { EVENT_TYPES, PLATFORMS, REGIONS } from "../shared/schema.js";
import { API_VERSION, MAX_BATCH, MAX_PROPS_BYTES, PROGRESSION_STATUSES } from "../../supabase/functions/_shared/event-spec.js";
import { Badge, Button, Card, Code, ErrorText, Notice, Select, Table, useLoad } from "./ui.jsx";
import { ENGINES, EVENT_FEEDS, KEY_PLACEHOLDER, guide } from "./snippets.js";
import { CreateKeyModal, ingestEndpoint, lastCreatedKey } from "./apikeys.jsx";

export function sdkBaseUrl() {
  try { return new URL("../sdk/", window.location.href).href; } catch (e) { return "../sdk/"; }
}

export function DeveloperDocs({ gameParam, engineParam }) {
  const { data, error } = useLoad(async () => {
    const [games, placements, keys] = await Promise.all([api.listGames(), api.listPlacements(), api.listApiKeys()]);
    return { games, placements, keys };
  }, [], { subscribe: api.subscribe });
  const games = data ? data.games : [];
  const [gameId, setGameId] = useState(gameParam || "");
  const [engine, setEngine] = useState(ENGINES.some(e => e.id === engineParam) ? engineParam : "unity");
  const [creating, setCreating] = useState(false);
  const [, setKeyTick] = useState(0);

  useEffect(() => { if (gameParam) setGameId(gameParam); }, [gameParam]);
  useEffect(() => {
    if (!gameId && games.length) {
      const withKey = data.keys.find(k => !k.revoked_at && games.some(g => g.id === k.game_id));
      setGameId(withKey ? withKey.game_id : games[0].id);
    }
  }, [games, gameId, data]);

  const game = games.find(g => g.id === gameId) || null;
  const placements = data ? data.placements.filter(p => p.game_id === gameId) : [];
  const activeKeys = data ? data.keys.filter(k => k.game_id === gameId && !k.revoked_at) : [];
  const fullKey = lastCreatedKey.gameId === gameId ? lastCreatedKey.key : null;
  const endpoint = ingestEndpoint();
  const g = useMemo(() => guide(engine, { endpoint, key: fullKey, placements, game, sdkBase: sdkBaseUrl() }),
    [engine, endpoint, fullKey, placements, game]);

  // Engine choice stays in the page (a route change would scroll back to the top).
  const pickEngine = (id) => setEngine(id);

  return (
    <div className="adm-docs">
      {error && <ErrorText error={error} />}
      <Card>
        <div className="adm-docs-hero">
          <div style={{ minWidth: 0 }}>
            <h2 className="adm-h2" style={{ fontSize: 18 }}>Connect a game in three steps</h2>
            <p className="adm-docs-lead">Mela Scale collects analytics from game builds over one HTTPS endpoint. Each game sends batches of events with its own API key; the dashboards for Kunta Content, brands and partners update from them within seconds. SDKs handle batching, retries, sessions and viewability for you.</p>
          </div>
          <div className="adm-docs-picker">
            <label htmlFor="docs-game" className="adm-small adm-muted">Fill the code in for</label>
            <Select id="docs-game" value={gameId} onChange={e => setGameId(e.target.value)}
              options={games.length ? games.map(x => ({ value: x.id, label: x.name })) : [{ value: "", label: "Loading games…" }]} />
          </div>
        </div>
        <ol className="adm-docs-steps">
          <li>
            <span className="adm-docs-num">1</span>
            <div>
              <b>Create an API key</b>
              <div className="adm-muted adm-small">{game ? `${activeKeys.length} active ${activeKeys.length === 1 ? "key" : "keys"} for ${game.name}.` : "One per game build or platform."}</div>
              <div style={{ marginTop: 8 }}>
                {fullKey ? <Badge tone="good" dot>Key ready below</Badge> : <Button onClick={() => setCreating(true)} disabled={!games.length}>Create key{game ? ` for ${game.name}` : ""}</Button>}
              </div>
            </div>
          </li>
          <li>
            <span className="adm-docs-num">2</span>
            <div>
              <b>Add the SDK for your engine</b>
              <div className="adm-muted adm-small">Unity, Unreal, JavaScript, React, Three.js, Godot, or plain HTTP from anything else.</div>
              <div style={{ marginTop: 8 }}><a className="adm-btn adm-btn-ghost" style={{ textDecoration: "none" }} href="#engine-guide" onClick={e => { e.preventDefault(); document.getElementById("engine-guide")?.scrollIntoView({ behavior: "smooth" }); }}>Pick your engine ↓</a></div>
            </div>
          </li>
          <li>
            <span className="adm-docs-num">3</span>
            <div>
              <b>Check events arrive</b>
              <div className="adm-muted adm-small">Run the game, then watch the game's Connect tab or the event stream.</div>
              <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap" }}>
                {game && <a className="adm-btn adm-btn-ghost" style={{ textDecoration: "none" }} href={`#/games/${game.id}/connect`}>Send a test event</a>}
                <a className="adm-btn adm-btn-ghost" style={{ textDecoration: "none" }} href="#/events">Event stream</a>
              </div>
            </div>
          </li>
        </ol>
      </Card>

      <div className="adm-grid adm-grid-2">
        <Card title="Your values" sub={game ? `For ${game.name}. Every code sample below already uses them.` : "Pick a game above."}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <Code label="Endpoint">{endpoint}</Code>
            {fullKey ? <Code label="API key (copy it now; it is shown only on this page, once)">{fullKey}</Code>
              : <Notice tone="muted">The samples use <code>{KEY_PLACEHOLDER}</code>. Create a key above and it is filled in here, or paste one you already have{activeKeys.length ? ` (${activeKeys.map(k => k.prefix + "…").join(", ")})` : ""}.</Notice>}
            {isDemo && <Notice tone="warn">Demo workspace: events sent from a real game build won't reach this browser. Use Send test event or the traffic simulator here; connect Supabase (Settings → General) for real builds.</Notice>}
          </div>
        </Card>
        <Card title="Placement keys" sub="Each branded surface has a key. The game sends it with placement events." pad={false}
          actions={game && <a className="adm-btn adm-btn-ghost" style={{ textDecoration: "none" }} href={`#/games/${game.id}/placements`}>Manage</a>}>
          <Table rows={placements} empty={game ? `${game.name} has no placements yet. Add the branded surfaces first.` : "—"} columns={[
            { key: "key", label: "Key", render: p => <code className="mono adm-small">{p.key}</code> },
            { key: "name", label: "Placement", render: p => <span className="adm-small">{p.name}{p.location ? ` · ${p.location}` : ""}</span> },
          ]} />
        </Card>
      </div>

      <Card title={<span id="engine-guide">Add the SDK</span>} sub={g.requirements}
        actions={null}>
        <div className="adm-docs-engines" role="tablist" aria-label="Engine">
          {ENGINES.map(e => (
            <button key={e.id} type="button" role="tab" aria-selected={engine === e.id} className={engine === e.id ? "on" : ""} onClick={() => pickEngine(e.id)}>
              <span>{e.label}</span><span className="adm-muted adm-small">{e.lang}</span>
            </button>
          ))}
        </div>
        {g.downloads.length > 0 && (
          <div className="adm-docs-downloads">
            {g.downloads.map(d => (
              <a key={d.label} className="adm-docs-download" href={d.href} download>
                <span aria-hidden="true">⤓</span>
                <span><b>{d.label}</b><span className="adm-muted adm-small">{d.note}</span></span>
              </a>
            ))}
          </div>
        )}
        <ol className="adm-docs-guide">
          {g.steps.map((s, i) => (
            <li key={i} className={s.title ? "" : "cont"}>
              {s.title && <h3>{s.title}</h3>}
              {s.text && <p>{s.text}</p>}
              {s.code && <Code label={s.lang || "code"}>{s.code}</Code>}
            </li>
          ))}
        </ol>
      </Card>

      <EventReference />
      <ApiReference endpoint={endpoint} />
      <DesignNotes />
      <GoLiveChecklist />

      {creating && <CreateKeyModal games={games} defaultGame={gameId} onClose={() => { setCreating(false); setKeyTick(t => t + 1); }} />}
    </div>
  );
}

function EventReference() {
  const rows = EVENT_TYPES.map(t => ({ ...t, feeds: EVENT_FEEDS[t.id] }));
  const groupLabel = { session: "Session", placement: "Brand placement", game: "Game" };
  return (
    <Card title="What to send" sub="Nine events cover everything the dashboards show. The SDKs send session_start and session_end for you; with the placement helpers they also send impression and viewable." pad={false}>
      <Table rows={rows} columns={[
        { key: "id", label: "event", render: t => <code className="mono adm-small">{t.id}</code> },
        { key: "group", label: "Kind", render: t => <span className="adm-small">{groupLabel[t.group]}</span> },
        { key: "help", label: "Send when", render: t => <span className="adm-small">{t.help}</span> },
        { key: "placement", label: "placement", render: t => <span className="adm-small">{t.needsPlacement ? "Required" : "Optional"}</span> },
        { key: "feeds", label: "Feeds", render: t => <span className="adm-small adm-muted">{t.feeds}</span> },
      ]} />
    </Card>
  );
}

function ApiReference({ endpoint }) {
  const fields = [
    { f: "event", t: "string", r: "yes", d: "One of the nine events above." },
    { f: "session_id", t: "string ≤128", r: "yes", d: "Same for every event in one play session. A new UUID per session." },
    { f: "event_id", t: "string 8–64", r: "recommended", d: "Unique per event (a UUID; letters, digits, - and _). A retried batch with the same ids is stored once." },
    { f: "placement", t: "string", r: "placement events", d: "The placement key from the game's Placements tab. Unknown keys are rejected." },
    { f: "name", t: "string 1–64", r: "custom events", d: "Your event name: letters, digits, _ . : or -, e.g. item_crafted." },
    { f: "player_id", t: "string ≤128", r: "recommended", d: "A stable anonymous id for the device or account. Never an email or real name. Unique players are counted from it." },
    { f: "platform", t: "string", r: "no", d: PLATFORMS.map(p => p.id).join(", ") + ". Defaults to unknown." },
    { f: "region", t: "string", r: "no", d: REGIONS.map(r => r.id).join(", ") + ". Defaults to unknown." },
    { f: "ts", t: "ISO 8601", r: "no", d: "When it happened (UTC). Defaults to the time it arrived; times more than 5 minutes ahead are set to now. Send it for events queued offline." },
    { f: "props", t: "object", r: "no", d: `Extra details, at most ${MAX_PROPS_BYTES} bytes of JSON. Read by the server: session_end.duration_sec, viewable.dwell_ms, conversion.value, progression.status (${PROGRESSION_STATUSES.join(" / ")}) + level + score.` },
  ];
  const errors = [
    { c: "200", m: "Processed. accepted counts stored events (including repeats of event_ids already stored); rejected lists the events that were not, by index, with a reason.", a: "Fix rejected events in code; don't resend them." },
    { c: "400", m: "Body isn't JSON, or has no events array.", a: "Fix the request; don't retry." },
    { c: "401", m: "Missing, malformed, unknown or revoked API key.", a: "Check the key; don't retry." },
    { c: "405", m: "Method other than GET, POST or OPTIONS.", a: "Use POST to send, GET to check a key." },
    { c: "413", m: `More than ${MAX_BATCH} events, or a body over 1 MB.`, a: "Split the batch." },
    { c: "429 / 5xx", m: "Busy, or storage failed.", a: "Resend the same batch later with backoff (5 s → 60 s)." },
  ];
  return (
    <Card title="API reference" sub={`Version ${API_VERSION}. One endpoint, JSON over HTTPS, an API key per game.`}>
      <div className="adm-docs-ref">
        <div className="adm-grid adm-grid-2">
          <div className="adm-docs-block">
            <h3>Send events</h3>
            <Code label="request">{`POST ${endpoint}
content-type: application/json
x-api-key: msk_…

{ "events": [ { "event": "…", "session_id": "…", … }, … ] }`}</Code>
            <Code label="200 response">{`{ "ok": true, "accepted": 3, "duplicates": 0,
  "rejected": [ { "index": 2, "reason": "Unknown placement \\"old-key\\"" } ] }`}</Code>
          </div>
          <div className="adm-docs-block">
            <h3>Check a key</h3>
            <Code label="request">{`GET ${endpoint}
x-api-key: msk_…`}</Code>
            <Code label="200 response">{`{ "ok": true, "api_version": "${API_VERSION}",
  "game": { "id": "…", "title": "…" },
  "placements": ["coastal-market-billboard", …] }`}</Code>
            <p className="adm-small adm-muted">Browsers can call it directly (CORS is open). navigator.sendBeacon can't set headers, so the key may also go in <code>?key=</code> for beacons.</p>
          </div>
        </div>
        <h3>Event fields</h3>
        <Table rows={fields} rowKey={r => r.f} columns={[
          { key: "f", label: "Field", render: r => <code className="mono adm-small">{r.f}</code> },
          { key: "t", label: "Type", render: r => <span className="adm-small">{r.t}</span> },
          { key: "r", label: "Required", render: r => <span className="adm-small">{r.r}</span> },
          { key: "d", label: "Notes", render: r => <span className="adm-small">{r.d}</span> },
        ]} />
        <h3>Responses and what to do</h3>
        <Table rows={errors} rowKey={r => r.c} columns={[
          { key: "c", label: "Status", render: r => <code className="mono adm-small">{r.c}</code> },
          { key: "m", label: "Meaning", render: r => <span className="adm-small">{r.m}</span> },
          { key: "a", label: "Client should", render: r => <span className="adm-small">{r.a}</span> },
        ]} />
        <h3>Limits</h3>
        <ul className="adm-steps">
          <li>Up to {MAX_BATCH} events and 1 MB per request. The SDKs send every 5 seconds or at 50 events.</li>
          <li>Each event's props: up to {MAX_PROPS_BYTES} bytes of JSON.</li>
          <li>Valid events in a batch are stored even when others in it are rejected.</li>
          <li>Backwards compatible: builds from before event_id, progression and custom events keep working unchanged.</li>
        </ul>
      </div>
    </Card>
  );
}

function DesignNotes() {
  return (
    <Card title="Why the API works this way" sub="The structure we chose, and what we ruled out.">
      <div className="adm-docs-why">
        <div><b>Batched REST over HTTPS.</b> Every engine has an HTTP client (UnityWebRequest, Unreal's HTTP module, fetch, Godot's HTTPRequest), it passes through firewalls and proxies, and a batch every few seconds costs a phone far less battery and data than a request per event. This is the model Segment, Amplitude and GameAnalytics use for game telemetry.</div>
        <div><b>One write-only key per game.</b> A key can send events for its own game and nothing else; it can't read a single number. That makes it safe to ship inside a build, where anyone can extract it, and you can revoke one build's key without touching the others. Dashboards read through signed-in accounts instead.</div>
        <div><b>A small fixed event vocabulary.</b> Nine events with fixed meanings keep every game's numbers comparable for brands (an impression in LIMA means the same as one in MAZU), with <code>custom</code> and <code>props</code> for anything game-specific.</div>
        <div><b>Idempotent retries.</b> Mobile networks drop responses. Each event carries an event_id, so resending a batch after a timeout can't double-count it.</div>
        <div className="adm-muted"><b>Not chosen:</b> GraphQL (extra weight in every game client, no benefit for write-only traffic), WebSockets (connections to keep alive on flaky mobile networks for data that isn't real-time), and gRPC (not usable from browsers or many engines without proxies).</div>
      </div>
    </Card>
  );
}

function GoLiveChecklist() {
  const items = [
    "The game sends session_start and session_end (the SDKs do it for you).",
    "Every branded surface has a placement key, and the build sends impressions for it (Mela Placement, observeElement or placement().update()).",
    "Interactions and clicks fire where the player actually uses the placement.",
    "player_id is anonymous: no emails, names or phone numbers anywhere in events or props.",
    "Release builds use their own key (e.g. \"Android 3.4\"), not the one from testing.",
    "Send test event shows accepted, and the game's Analytics tab shows the session.",
  ];
  return (
    <Card title="Before you ship" sub="A quick check for each new build.">
      <ul className="adm-docs-checklist">
        {items.map((t, i) => <li key={i}><span aria-hidden="true">☐</span>{t}</li>)}
      </ul>
    </Card>
  );
}
