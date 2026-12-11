# Mela Scale

In-game brand analytics by Kunta Content, as two platforms that share one data layer:

| | Who | URL path | What it does |
|---|---|---|---|
| **Admin portal** | Kunta Content team | `/admin/` | Manage games (LIMA, MAZU, SANGO, HIRU, KUSHABA, IMAGINARIUM and new ones), their placements and analytics connections (API keys, SDK snippets, test events, live event stream), clients and campaigns. **Settings → API keys** lists every game's keys; **Settings → Developer docs** is the integration guide for game teams |
| **Client portal** | Brands and partners | `/client/` | The original Claude Design dashboard, showing the signed-in brand's own campaigns: reach, session length, engagement, daily trend, funnel, placements, platforms, regions and live activity. Partners (AU, YMCA, Hello Tractor and others) also get **Games you back**: sessions, players, play time, platforms and regions for every game linked to them |
| **Shared campaign page** | Anyone with a link | `/share/#<token>` | One campaign's results page, read-only and without signing in. Opened from a share link a brand user or Kunta Content staff made |

Live site: https://dgtechbuilder.github.io/melascale/ (deployed by `.github/workflows/deploy-pages.yml` on every push to `main`).

## How data flows

```
game build ──(SDK + API key)──▶ ingest function ──▶ events table
                                                        │
admin portal ◀── rollups for every game ────────────────┤
client portal ◀── rollups for the client's own placements only (row-level security)
```

A **campaign** ties a client to placements in one game for a date range; it decides what that client can see.
A **partner link** (`partner_games`) ties a client to a game it backs. Its people then see that game's
game-level play (no placement or ad numbers, which stay with each brand's own campaigns). New partners are
linked automatically to the catalogue games whose `partners` list names them, and staff can change the
links on the client's page in the admin portal. Screenshot: [docs/screenshots/partner-games-light.png](docs/screenshots/partner-games-light.png).

## Demo mode vs Supabase

With no backend configured, both portals run in **demo mode**: data is kept in the browser,
the 30-day history of live games is generated sample traffic, and the admin portal has a
**Simulate game traffic** button that plays game sessions through the real ingest path.
The GitHub Pages site runs this way. Changes made in the admin portal show up in the client
portal in the same browser.

The game list is live in every mode: the portal chooser and the admin portal read Kunta Content's
games from the **MelaPress** Supabase catalogue (`public.games`, read-only).

The portal chooser also has a **TemoLima progress** section. A player signs in with their
player code (TemoLima → Settings) and sees their level, points, coins, streak, play time and
achievements, read-only, through `public.temolima_progress(player code)` on MelaPress
([SQL](supabase/melapress/20261128_temolima_progress.sql)). The TemoLima tables keep RLS on with
no policies, so that function is the only way the page reads them; if it isn't there, the page
falls back to the game's own save lookup, `temolima_restore`. The code is kept on the device
until the player signs out. Screenshot: [docs/screenshots/player-progress-light.png](docs/screenshots/player-progress-light.png).

## Read-only campaign links

A brand user (client portal → **Share link** in the header) or Kunta Content staff (admin → a
campaign → **Read-only links**) can make a link to one campaign's results page. Anyone with the link
sees that campaign's dashboard without signing in; there is no account menu, campaign switcher or
settings, and nothing can be changed. Each link can be labelled, can expire (never, 7 days, 30 days, or
when the campaign ends) and can be revoked at any time; the list shows views and when it was last opened.
A link also stops working if its campaign goes back to draft.

The link is `<site>/share/#<token>`. The token is 144 random bits and sits after `#`, so it never reaches
a server log or a Referer header. Only its SHA-256 hash is stored, so the full link is shown once, when
it is made. In Supabase mode the page reads through token-only functions in
[`0002_campaign_share_links.sql`](supabase/migrations/0002_campaign_share_links.sql); in demo mode a link
opens only in the browser that made it, because demo data lives in that browser.

## Connecting games (API and SDKs)

Games send analytics to one endpoint with a write-only API key per game: `POST …/functions/v1/ingest` with
batches of up to 500 events (`GET` checks a key). Nine events cover the dashboards: sessions, the five brand
placement events, conversions, level progression and named custom events. Each event carries an `event_id`, so
retried batches are stored once. The rules live in one file, [`supabase/functions/_shared/event-spec.js`](supabase/functions/_shared/event-spec.js),
used by the edge function, the demo backend and the tests.

SDKs in [`sdk/`](sdk), published with the site at `<site>/sdk/` (zips per engine):

| Engine | Files | Highlights |
|---|---|---|
| Unity 2019.4+ | `sdk/unity/` | No-code bootstrap component; `MelaPlacement` component measures impressions and viewability |
| Unreal Engine 5 | `sdk/unreal/MelaScale/` | Plugin with Project Settings, a game-instance subsystem (all Blueprint-callable) and a `Mela Placement` component |
| JavaScript / HTML5 | `sdk/mela-sdk.js`, `mela-sdk.mjs` | No dependencies; `observeElement` for DOM, `placement().update()` for canvas games |
| React | `sdk/react/mela-react.js` | `MelaProvider`, `usePlacement` (ref-based viewability), `useMela` |
| Three.js | `sdk/three/mela-three.js` | Projects meshes through the camera, optional occlusion check |
| Godot 4 | `sdk/godot/mela_scale.gd` | Autoload; flushes on close |
| Anything else | plain HTTP | `curl` examples in the docs |

The admin portal's **Settings → Developer docs** walks through each engine with code filled in for the chosen
game, the API reference, and a pre-release checklist. Screenshot: [docs/screenshots/developer-docs.png](docs/screenshots/developer-docs.png).
Repository version: [docs/INTEGRATION.md](docs/INTEGRATION.md).

To run the full backend on the MelaPress project: see [docs/BACKEND.md](docs/BACKEND.md).

## Run it

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:5173/admin/ or http://localhost:5173/client/.

## Layout

| Path | Contents |
|---|---|
| `index.html` | Landing page linking the two portals, with the game catalogue and TemoLima player progress |
| `share/` | Page that read-only campaign links open (`src/share/`) |
| `src/shared/` | Design tokens and styles, charts, data layer (`api/demo.js`, `api/supabase.js`), event validation, rollups, campaign metrics and share links (`share.js`, `ShareLinks.jsx`) |
| `src/admin/` | Admin portal: overview, games (analytics, placements, connect), campaigns, clients, event stream, settings (general, API keys `apikeys.jsx`, developer docs `devdocs.jsx` with per-engine guides in `snippets.js`) |
| `src/client/` | Client portal: sign-in and campaign switcher (`session.jsx`) around the original dashboard |
| `supabase/` | Database migrations with row-level security, seed data, the `ingest` edge function and its shared rules (`functions/_shared/`); `melapress/` records SQL applied to the MelaPress project |
| `tests/` | Unit tests (`npm test`, Node's built-in runner) |
| `sdk/` | Game SDKs: JavaScript (+ React and Three.js helpers), Unity, Unreal plugin, Godot. `build/sdk-files.js` publishes them at `<site>/sdk/` with a zip per engine |
| `docs/` | Backend setup, game integration guide, design system notes |

Sections of the client dashboard that have no live source yet (social listening, holdout lift,
player cohorts, AI insights, weekly reports) keep the design's sample figures and are labelled
**Sample data** on screen.
