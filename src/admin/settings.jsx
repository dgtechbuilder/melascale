/* Settings: the data backend and team access (General), every game's API keys, and the
   developer docs game teams follow to connect a game. Routes: #/settings, #/settings/keys,
   #/settings/docs[/<gameId>[/<engine>]]. */
import React, { useState } from "react";
import { api, isDemo } from "../shared/api/index.js";
import { Button, Card, Code, Notice, Page, Tabs } from "./ui.jsx";
import { ApiKeysPanel } from "./apikeys.jsx";
import { DeveloperDocs } from "./devdocs.jsx";
import { go } from "./app.jsx";

const TABS = [
  { id: "general", label: "General" },
  { id: "keys", label: "API keys" },
  { id: "docs", label: "Developer docs" },
];
const SUBS = {
  general: "Data backend and team access",
  keys: "Keys that let game builds send analytics",
  docs: "How to connect a game: Unity, Unreal, JavaScript, React, Three.js, Godot or plain HTTP",
};

export function SettingsPage({ session, tab, gameParam, engineParam }) {
  const current = TABS.some(t => t.id === tab) ? tab : "general";
  return (
    <Page title="Settings" sub={SUBS[current]}>
      <Tabs tabs={TABS} value={current} onChange={t => go(t === "general" ? "settings" : `settings/${t}`)} />
      {current === "general" && <GeneralSettings session={session} />}
      {current === "keys" && <ApiKeysPanel />}
      {current === "docs" && <DeveloperDocs gameParam={gameParam && gameParam !== "_" ? gameParam : ""} engineParam={engineParam} />}
    </Page>
  );
}

function GeneralSettings({ session }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <div className="adm-grid adm-grid-2">
        <Card title="Data backend" sub={isDemo ? "Demo workspace" : "Supabase"}>
          {isDemo ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 12, fontSize: 13 }}>
              <Notice tone="warn">This is the demo workspace. Games, clients, campaigns, keys and test events are saved in this browser only, and the 30-day history for live games is generated sample traffic.</Notice>
              <div>To collect real analytics from game builds and give clients their own logins, connect a Supabase project:</div>
              <ol className="adm-steps">
                <li>Create a Supabase project and run the migrations in <code>supabase/migrations/</code> in order.</li>
                <li>Deploy the ingest function: <code>supabase functions deploy ingest --no-verify-jwt</code>.</li>
                <li>Add your team to the <code>staff</code> table.</li>
                <li>Build with <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> set (GitHub repository variables for the Pages deploy).</li>
              </ol>
              <div>Full steps are in <code>docs/BACKEND.md</code>.</div>
              {api.capabilities.reset && (
                confirm ? (
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <span>Reset the demo workspace? Your changes in this browser are lost.</span>
                    <Button kind="danger" onClick={async () => { await api.reset(); setConfirm(false); }}>Reset demo data</Button>
                    <Button kind="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
                  </div>
                ) : <div><Button kind="ghost" onClick={() => setConfirm(true)}>Reset demo data…</Button></div>
              )}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 13 }}>
              <Notice tone="good">Connected. Games send events to the ingest function below.</Notice>
              <Code label="Ingest endpoint">{api.ingestUrl}</Code>
            </div>
          )}
        </Card>
        <Card title="Team access" sub="Who can use this admin portal">
          <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 13 }}>
            <div>Signed in as <b>{session.name}</b> ({session.email}).</div>
            {isDemo
              ? <div className="adm-muted">In the demo, the admin portal opens without sign-in.</div>
              : <>
                  <div>Team members are the rows in the <code>staff</code> table. Add someone with:</div>
                  <Code label="SQL">{`insert into public.staff (email, name, role)\nvalues ('name@kuntacontent.com', 'Name', 'admin');`}</Code>
                </>}
          </div>
        </Card>
      </div>
      <Card title="Connecting games" sub="API keys and the integration guide have their own tabs.">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button kind="ghost" onClick={() => go("settings/keys")}>API keys</Button>
          <Button kind="ghost" onClick={() => go("settings/docs")}>Developer docs</Button>
        </div>
      </Card>
    </>
  );
}
