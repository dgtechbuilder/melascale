/* Settings → API keys: every game's keys in one place. A key lets one game build send events
   (write-only, scoped to that game); it can't read analytics, so it is safe to ship in a build. */
import React, { useMemo, useState } from "react";
import { api } from "../shared/api/index.js";
import { fmtDate, timeAgo } from "../shared/format.js";
import { Badge, Button, Card, Code, CopyButton, ErrorText, Field, GameChip, Input, Modal, Notice, Select, Table, useLoad } from "./ui.jsx";
import { go } from "./app.jsx";
import { ENDPOINT_PLACEHOLDER } from "./snippets.js";

/* The key made most recently in this tab, so the developer docs can fill it into the code.
   Kept in memory only: keys are shown once and never stored in plain text. */
export const lastCreatedKey = { gameId: null, key: null };

export function ingestEndpoint() {
  return api.ingestUrl || ENDPOINT_PLACEHOLDER;
}

export function ApiKeysPanel() {
  const [gameId, setGameId] = useState("");
  const [showRevoked, setShowRevoked] = useState(false);
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [err, setErr] = useState(null);
  const { data, error } = useLoad(async () => {
    const [keys, games] = await Promise.all([api.listApiKeys(), api.listGames()]);
    return { keys, games };
  }, [], { subscribe: api.subscribe, interval: 15000 });

  const games = data ? data.games : [];
  const gameOf = id => games.find(g => g.id === id);
  const rows = useMemo(() => (data ? data.keys : [])
    .filter(k => (!gameId || k.game_id === gameId) && (showRevoked || !k.revoked_at))
    .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || "")), [data, gameId, showRevoked]);
  const activeCount = data ? data.keys.filter(k => !k.revoked_at).length : 0;
  const revokedCount = data ? data.keys.length - activeCount : 0;

  const revoke = async (k) => {
    setErr(null);
    try { await api.revokeApiKey(k.id); setConfirm(null); }
    catch (e) { setErr(e.message); }
  };

  return (
    <>
      <div className="adm-grid adm-grid-main">
        <Card title="API keys" sub="One key per game build or platform. A key can only send events for its game; it can't read any analytics, so it is safe to ship inside a build. Revoke a key to cut off builds that use it."
          actions={<Button onClick={() => setCreating(true)}>+ Create API key</Button>} pad={false}>
          <div className="adm-toolbar">
            <div style={{ width: 240, maxWidth: "100%" }}>
              <label htmlFor="keys-game" className="vis-hidden">Game</label>
              <Select id="keys-game" value={gameId} onChange={e => setGameId(e.target.value)}
                options={[{ value: "", label: "All games" }, ...games.map(g => ({ value: g.id, label: g.name }))]} />
            </div>
            <label className="adm-check"><input type="checkbox" checked={showRevoked} onChange={e => setShowRevoked(e.target.checked)} />Show revoked ({revokedCount})</label>
            <span className="adm-muted adm-small" style={{ marginLeft: "auto" }}>{activeCount} active</span>
          </div>
          {(error || err) && <div style={{ padding: "0 16px 12px" }}><ErrorText error={error || err} /></div>}
          {!data ? <div className="adm-empty">Loading…</div> : (
            <Table rows={rows} empty={gameId ? "No keys for this game yet." : "No API keys yet. Create one for each game you want to connect."} columns={[
              { key: "game", label: "Game", render: k => { const g = gameOf(k.game_id); return g ? <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}><GameChip game={g} size={22} /><a className="adm-link" href={`#/games/${g.id}/connect`} onClick={e => e.stopPropagation()}>{g.name}</a></span> : <span className="adm-muted">Removed game</span>; } },
              { key: "label", label: "Key", render: k => <span><b style={{ fontWeight: 600 }}>{k.label}</b><div className="mono adm-small adm-muted">{k.prefix}… · made {k.created_at ? fmtDate(k.created_at.slice(0, 10)) : "—"}</div></span> },
              { key: "used", label: "Last used", render: k => <span className="adm-small">{k.last_used_at ? timeAgo(k.last_used_at) : "Never"}</span> },
              { key: "status", label: "Status", render: k => k.revoked_at ? <Badge tone="bad">Revoked</Badge> : k.last_used_at ? <Badge tone="good" dot>Active</Badge> : <Badge tone="warn">Not used yet</Badge> },
              { key: "act", label: "", align: "right", render: k => k.revoked_at ? null : confirm === k.id ? (
                <span style={{ display: "inline-flex", gap: 6 }}>
                  <Button kind="danger" onClick={() => revoke(k)}>Revoke now</Button>
                  <Button kind="ghost" onClick={() => setConfirm(null)}>Keep</Button>
                </span>
              ) : <Button kind="ghost" aria-label={`Revoke ${k.label}`} onClick={() => setConfirm(k.id)}>Revoke</Button> },
            ]} />
          )}
        </Card>
        <Card title="Where games send events" sub="Every key uses the same endpoint.">
          <div style={{ display: "flex", flexDirection: "column", gap: 12, fontSize: 13 }}>
            <Code label="Ingest endpoint">{ingestEndpoint()}</Code>
            <ul className="adm-steps">
              <li>Send the key in the <code>x-api-key</code> header.</li>
              <li>Make separate keys per platform or release, so you can revoke one without breaking the others.</li>
              <li>Keys are stored as a SHA-256 hash and shown once, when they are made.</li>
            </ul>
            <div><a className="adm-btn adm-btn-ghost" style={{ textDecoration: "none" }} href="#/settings/docs">Open the integration guide →</a></div>
          </div>
        </Card>
      </div>
      {creating && <CreateKeyModal games={games} defaultGame={gameId} onClose={() => setCreating(false)} />}
    </>
  );
}

export function CreateKeyModal({ games, defaultGame, onClose }) {
  const [gameId, setGameId] = useState(defaultGame || (games[0] && games[0].id) || "");
  const [label, setLabel] = useState("");
  const [made, setMade] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const game = games.find(g => g.id === gameId);

  const create = async () => {
    setErr(null);
    if (!gameId) return setErr("Pick a game.");
    setBusy(true);
    try {
      const r = await api.createApiKey(gameId, label.trim() || `${game ? game.name : "Game"} build`);
      lastCreatedKey.gameId = gameId;
      lastCreatedKey.key = r.key;
      setMade(r.key);
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  if (made) {
    return (
      <Modal title={`API key for ${game ? game.name : "your game"}`} onClose={onClose}
        footer={<><Button kind="ghost" onClick={onClose}>Done</Button><Button onClick={() => { onClose(); go(`settings/docs/${gameId}`); }}>Show me how to add it →</Button></>}>
        <Notice tone="warn">Copy this key now. It is stored only as a hash and won't be shown again.</Notice>
        <div className="adm-key" data-testid="new-key">{made}</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <CopyButton text={made} label="Copy key" />
          <CopyButton text={ingestEndpoint()} label="Copy endpoint" />
        </div>
        <div className="adm-muted adm-small">The integration guide fills this key into every code sample while this page stays open.</div>
      </Modal>
    );
  }
  return (
    <Modal title="Create an API key" onClose={onClose}
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button onClick={create} disabled={busy || !gameId}>Create key</Button></>}>
      <Field label="Game" id="nk-game">
        <Select id="nk-game" value={gameId} onChange={e => setGameId(e.target.value)} options={games.length ? games.map(g => ({ value: g.id, label: g.name })) : [{ value: "", label: "Add a game first" }]} />
      </Field>
      <Field label="Label" id="nk-label" hint="Where the key is used, so you know which one to revoke later.">
        <Input id="nk-label" value={label} onChange={e => setLabel(e.target.value)} placeholder={`e.g. ${game ? game.name : "Game"} Android 3.4`} />
      </Field>
      <ErrorText error={err} />
    </Modal>
  );
}
