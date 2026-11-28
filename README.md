# Mela Scale

In-game brand analytics by Kunta Content, as two platforms that share one data layer:

| | Who | URL path | What it does |
|---|---|---|---|
| **Admin portal** | Kunta Content team | `/admin/` | Manage games (LIMA, MAZU, SANGO, HIRU, KUSHABA, IMAGINARIUM and new ones), their placements and analytics connections (API keys, SDK snippets, test events, live event stream), clients and campaigns |
| **Client portal** | Brands and partners | `/client/` | The original Claude Design dashboard, showing the signed-in brand's own campaigns: reach, session length, engagement, daily trend, funnel, placements, platforms, regions and live activity. Partners (AU, YMCA, Hello Tractor and others) also get **Games you back**: sessions, players, play time, platforms and regions for every game linked to them |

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

To run the full backend on the MelaPress project: see [docs/BACKEND.md](docs/BACKEND.md). Game teams integrate with
[docs/INTEGRATION.md](docs/INTEGRATION.md).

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
| `src/shared/` | Design tokens and styles, charts, data layer (`api/demo.js`, `api/supabase.js`), event validation, rollups and campaign metrics |
| `src/admin/` | Admin portal: overview, games (analytics, placements, connect), campaigns, clients, event stream, settings |
| `src/client/` | Client portal: sign-in and campaign switcher (`session.jsx`) around the original dashboard |
| `supabase/` | Database migration with row-level security, seed data, `ingest` edge function; `melapress/` records SQL applied to the MelaPress project |
| `tests/` | Unit tests (`npm test`, Node's built-in runner) |
| `sdk/` | `mela-sdk.js` for WebGL/HTML5 games, `unity/MelaScale.cs` for Unity |
| `docs/` | Backend setup, game integration guide, design system notes |

Sections of the client dashboard that have no live source yet (social listening, holdout lift,
player cohorts, AI insights, weekly reports) keep the design's sample figures and are labelled
**Sample data** on screen.
