/* Clients and partners: the brands buying placements, the organisations backing games, the games
   each one backs, and the people who can sign in to the client portal. */
import React, { useEffect, useState } from "react";
import { api, isDemo } from "../shared/api/index.js";
import { fmtDate, fmtMoney, initials, isoDay } from "../shared/format.js";
import { campaignStatus } from "../shared/schema.js";
import { Button, Card, ErrorText, Field, GameChip, Input, Modal, Page, Table, Notice, useLoad } from "./ui.jsx";
import { catalogNamesPartner, gamesNamingPartner, unlinkedCatalogPartners } from "../shared/partners.js";
import { CampaignStatus } from "./common.jsx";
import { CampaignModal } from "./campaigns.jsx";
import { go } from "./app.jsx";

function ClientMark({ client, size = 28 }) {
  return <span className="adm-chip" style={{ width: size, height: size, fontSize: size * 0.36, background: `oklch(0.55 0.13 ${client.hue ?? 80})` }} aria-hidden="true">{initials(client.name)}</span>;
}

export function ClientsPage() {
  const today = isoDay();
  const [adding, setAdding] = useState(false);
  const { data, error } = useLoad(async () => {
    const [clients, campaigns, users, links, games] = await Promise.all([api.listClients(), api.listCampaigns(), api.listClientUsers(), api.listPartnerGames(), api.listGames()]);
    return { clients, campaigns, users, links, games };
  }, [], { subscribe: api.subscribe });
  if (!data) return <Page title="Clients & partners" sub={error || "Loading…"} />;
  const unlinked = unlinkedCatalogPartners(data.games, data.clients);
  return (
    <Page title="Clients & partners" sub="Brands with campaigns and organisations backing Kunta Content games. People you add here can sign in to the client portal and see their own campaigns and the games they back."
      actions={<Button onClick={() => setAdding(true)}>+ Add client or partner</Button>}>
      <Card pad={false}>
        <Table onRow={c => go(`clients/${c.id}`)} rows={data.clients} empty="No clients yet." columns={[
          { key: "name", label: "Client", render: c => <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}><ClientMark client={c} /><span><b style={{ fontWeight: 600 }}>{c.name}</b><div className="adm-muted adm-small">{c.industry}</div></span></span> },
          { key: "backs", label: "Games backed", align: "right", render: c => <span className="mono">{data.links.filter(l => l.client_id === c.id).length}</span> },
          { key: "users", label: "Portal users", align: "right", render: c => <span className="mono">{data.users.filter(u => u.client_id === c.id).length}</span> },
          { key: "live", label: "Live campaigns", align: "right", render: c => <span className="mono">{data.campaigns.filter(x => x.client_id === c.id && campaignStatus(x, today) === "live").length}</span> },
          { key: "budget", label: "Total budget", align: "right", render: c => { const t = data.campaigns.filter(x => x.client_id === c.id).reduce((a, x) => a + x.budget, 0); return <span className="mono tnum">{t ? fmtMoney(t) : "—"}</span>; } },
        ]} />
      </Card>
      {unlinked.length > 0 && (
        <Card title="Partners named in the catalogue" sub="These names are on games in the MelaPress catalogue but have no partner account yet. Add one to link it to those games, then give its people access." pad={false}>
          <Table rows={unlinked} rowKey={p => p.name} columns={[
            { key: "name", label: "Partner", render: p => <b style={{ fontWeight: 600 }}>{p.name}</b> },
            { key: "games", label: "Backs", render: p => <span className="adm-small">{p.gameIds.map(id => (data.games.find(g => g.id === id) || {}).name).filter(Boolean).join(", ")}</span> },
            { key: "act", label: "", align: "right", render: p => <Button kind="ghost" onClick={() => setAdding({ name: p.name })}>+ Add partner</Button> },
          ]} />
        </Card>
      )}
      {adding && <ClientModal preset={adding === true ? null : adding} games={data.games} onClose={() => setAdding(false)} onSaved={c => { setAdding(false); go(`clients/${c.id}`); }} />}
    </Page>
  );
}

function ClientModal({ client, preset, games = [], onClose, onSaved }) {
  const [f, setF] = useState(() => client ? { ...client } : { name: "", industry: preset ? "Partner" : "", contact_email: "", ...(preset || {}) });
  const [err, setErr] = useState(null);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const save = async () => {
    setErr(null);
    if (!f.name.trim()) return setErr("Enter the client's name.");
    try {
      const saved = await api.saveClient({ ...f, name: f.name.trim(), contact_email: (f.contact_email || "").trim().toLowerCase() });
      if (!client && saved.contact_email) await api.addClientUser(saved.id, saved.contact_email).catch(() => {});
      // A new partner is linked straight away to the catalogue games that name it.
      const named = client ? [] : gamesNamingPartner(games, saved.name);
      if (named.length) await api.setPartnerGames(saved.id, named);
      onSaved(saved);
    } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title={client ? `Edit ${client.name}` : preset ? `Add ${preset.name}` : "Add a client or partner"} onClose={onClose}
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button onClick={save}>{client ? "Save" : "Add"}</Button></>}>
      <Field label="Company name" id="cl-name"><Input id="cl-name" value={f.name} onChange={e => set("name", e.target.value)} placeholder="Hello Tractor" /></Field>
      <Field label="Industry" id="cl-ind"><Input id="cl-ind" value={f.industry} onChange={e => set("industry", e.target.value)} placeholder="Agritech" /></Field>
      <Field label="Main contact email" id="cl-email" hint={client ? undefined : "Gets client portal access straight away."}><Input id="cl-email" type="email" value={f.contact_email || ""} onChange={e => set("contact_email", e.target.value)} placeholder="marketing@brand.com" /></Field>
      {!client && gamesNamingPartner(games, f.name).length > 0 && (
        <Notice>Linked on save to {gamesNamingPartner(games, f.name).map(id => games.find(g => g.id === id).name).join(", ")}, which name {f.name.trim()} as a partner in the catalogue.</Notice>
      )}
      <ErrorText error={err} />
    </Modal>
  );
}

export function ClientDetail({ id }) {
  const today = isoDay();
  const [editing, setEditing] = useState(false);
  const [newCampaign, setNewCampaign] = useState(false);
  const [email, setEmail] = useState("");
  const [err, setErr] = useState(null);
  const { data, error } = useLoad(async () => {
    const [clients, campaigns, users, games, links] = await Promise.all([api.listClients(), api.listCampaigns({ clientId: id }), api.listClientUsers(id), api.listGames(), api.listPartnerGames({ clientId: id })]);
    return { client: clients.find(c => c.id === id), clients, campaigns, users, games, backed: links.map(l => l.game_id) };
  }, [id], { subscribe: api.subscribe });
  if (error) return <Page title="Client" sub={error} />;
  if (!data) return <Page title="Client" sub="Loading…" />;
  if (!data.client) return <Page title="Client not found" sub={<a className="adm-link" href="#/clients">Back to clients</a>} />;
  const { client } = data;
  const invite = async (e) => {
    e.preventDefault();
    setErr(null);
    const v = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return setErr("Enter a valid email address.");
    try { await api.addClientUser(client.id, v); setEmail(""); } catch (x) { setErr(x.message); }
  };
  const viewAs = async () => {
    if (isDemo) await api.signInAsClient(client.id);
    window.open("../client/", "_blank", "noopener");
  };
  return (
    <Page
      title={<span style={{ display: "inline-flex", alignItems: "center", gap: 12 }}><ClientMark client={client} size={32} />{client.name}</span>}
      sub={<span style={{ display: "inline-flex", gap: 10, flexWrap: "wrap" }}><a className="adm-back" href="#/clients">← Clients</a><span>{client.industry}</span><span>{client.contact_email}</span></span>}
      actions={<><Button kind="ghost" onClick={() => setEditing(true)}>Edit</Button><Button kind="ghost" onClick={viewAs}>{isDemo ? "View as client ↗" : "Client portal ↗"}</Button><Button onClick={() => setNewCampaign(true)}>+ New campaign</Button></>}>
      <div className="adm-grid adm-grid-main">
        <Card title="Campaigns" pad={false}>
          <Table onRow={c => go(`campaigns/${c.id}`)} rows={data.campaigns} empty="No campaigns yet." columns={[
            { key: "name", label: "Campaign", render: c => <b style={{ fontWeight: 600 }}>{c.name}</b> },
            { key: "game", label: "Game", render: c => (data.games.find(g => g.id === c.game_id) || {}).name },
            { key: "status", label: "Status", render: c => <CampaignStatus campaign={c} today={today} /> },
            { key: "dates", label: "Dates", render: c => <span className="adm-small">{fmtDate(c.start_date)} – {fmtDate(c.end_date)}</span> },
            { key: "budget", label: "Budget", align: "right", render: c => <span className="mono tnum">{fmtMoney(c.budget)}</span> },
          ]} />
        </Card>
        <Card title="Client portal access" sub="These people can sign in and see this account's campaigns and the games it backs, and nothing else.">
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <form onSubmit={invite} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 180 }}><Field label="Add someone by email" id="cu-email"><Input id="cu-email" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@brand.com" /></Field></div>
              <Button type="submit">Give access</Button>
            </form>
            <ErrorText error={err} />
            {!isDemo && <Notice>They sign in at the client portal with a one-time email link. Send one from here to invite them.</Notice>}
            <Table rows={data.users} empty="Nobody has access yet." columns={[
              { key: "email", label: "Email", render: u => <span className="adm-small">{u.email}</span> },
              { key: "act", label: "", align: "right", render: u => (
                <span style={{ display: "inline-flex", gap: 6 }}>
                  {!isDemo && <InviteButton email={u.email} />}
                  <Button kind="danger" onClick={() => api.removeClientUser(u.id)}>Remove</Button>
                </span>
              ) },
            ]} />
          </div>
        </Card>
      </div>
      <BackedGames client={client} games={data.games} backed={data.backed} />
      {editing && <ClientModal client={client} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
      {newCampaign && <CampaignModal games={data.games} clients={data.clients} presetClient={client.id} onClose={() => setNewCampaign(false)} onSaved={c => go(`campaigns/${c.id}`)} />}
    </Page>
  );
}

/* Emails a one-time sign-in link to the client portal. */
function InviteButton({ email }) {
  const [state, setState] = useState("idle");
  const send = async () => {
    setState("sending");
    try {
      await api.sendSignInLink(email, new URL("../client/", window.location.href).href);
      setState("sent");
    } catch (e) { setState("error"); alert(`Couldn't send the link: ${e.message}`); }
  };
  return (
    <Button kind="ghost" onClick={send} disabled={state === "sending"}>
      {state === "sent" ? "Link sent ✓" : state === "sending" ? "Sending…" : "Send sign-in link"}
    </Button>
  );
}

/* Which catalogue games this partner backs. Its portal users see game-level play for each one. */
function BackedGames({ client, games, backed }) {
  const [sel, setSel] = useState(backed);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);
  const key = backed.slice().sort().join(",");
  useEffect(() => { setSel(backed); }, [key]);
  const dirty = sel.slice().sort().join(",") !== key;
  const named = games.filter(g => catalogNamesPartner(g, client.name));
  const toggle = (id) => setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]);
  const save = async () => {
    setErr(null); setSaving(true);
    try { await api.setPartnerGames(client.id, sel); } catch (e) { setErr(e.message); }
    setSaving(false);
  };
  const sorted = games.slice().sort((a, b) => (catalogNamesPartner(b, client.name) - catalogNamesPartner(a, client.name)) || a.name.localeCompare(b.name));
  return (
    <Card title="Games they back" sub={`${client.name}'s portal users see sessions, players and play time for these games. Placement numbers stay limited to their own campaigns.`}
      actions={<>
        {named.some(g => !sel.includes(g.id)) && <Button kind="ghost" onClick={() => setSel(s => [...new Set([...s, ...named.map(g => g.id)])])}>Tick catalogue matches</Button>}
        <Button onClick={save} disabled={!dirty || saving}>{saving ? "Saving…" : "Save"}</Button>
      </>}>
      <div className="adm-checks">
        {sorted.map(g => (
          <label key={g.id} className="adm-check">
            <input type="checkbox" checked={sel.includes(g.id)} onChange={() => toggle(g.id)} />
            <GameChip game={g} size={18} />{g.name}
            {catalogNamesPartner(g, client.name) && <span className="adm-muted adm-small">· named in catalogue</span>}
          </label>
        ))}
        {!games.length && <span className="adm-muted adm-small">No games yet.</span>}
      </div>
      <ErrorText error={err} />
    </Card>
  );
}
