# Connecting a game to Mela Scale

The full, interactive version of this guide is in the admin portal under **Settings → Developer docs**:
it fills every code sample with the chosen game's endpoint, API key and placement keys, and links the SDK
downloads. This page is the same material for reading in the repository.

## In three steps

1. **Create an API key**: admin portal → **Settings → API keys → Create API key** (or a game's
   **Connect analytics** tab). One key per game build or platform. The key is shown once.
2. **Add the SDK** for your engine (below). Every SDK batches events, retries on network errors,
   tracks sessions, and can measure placement viewability for you.
3. **Check events arrive**: **Send test event** / **Check key** on the game's Connect tab, then the
   **Event stream**.

## The API

One endpoint, JSON over HTTPS, a write-only key per game (API version 1.1).

| | |
|---|---|
| Send events | `POST https://<project>.supabase.co/functions/v1/ingest` with `x-api-key: msk_…` and `{ "events": [ … ] }` |
| Check a key | `GET` the same URL with the same header → `{ "ok": true, "api_version": "1.1", "game": { "id", "title" }, "placements": [ … ] }` |
| Beacons | `navigator.sendBeacon` can't set headers, so the key may go in `?key=msk_…` |
| Limits | 500 events and 1 MB per request; `props` up to 4096 bytes of JSON per event |

**Why this shape**: batched REST works from every engine's HTTP client and costs phones far less battery
than a request per event (the model Segment, Amplitude and GameAnalytics use). A key can only send events
for its game, never read analytics, so it is safe inside a shipped build and can be revoked per build.
A small fixed event vocabulary keeps numbers comparable across games for brands. Each event carries an
`event_id`, so resending a batch after a timeout can't double-count. GraphQL, WebSockets and gRPC were
ruled out: heavier clients, connections to keep alive on mobile, or no browser support, with no gain for
write-only telemetry.

### Events

| `event` | Placement | Send when | Feeds |
|---|---|---|---|
| `session_start` | optional | The player opens the game | Sessions, daily players, platforms, regions |
| `session_end` | optional | The session closes. `props.duration_sec` = seconds played | Play time, session length |
| `impression` | required | A branded placement renders on screen | Impressions, reach |
| `viewable` | required | ≥50% of it on screen for ≥1 s. `props.dwell_ms` optional | Viewability, reach |
| `interaction` | required | The player touches, equips, uses or walks into it | Engagement |
| `click` | required | The player opens a brand link or offer | Clicks, funnel |
| `conversion` | optional | An attributed purchase or sign-up. `props.value`, `props.currency` optional | Conversions, ROI |
| `progression` | optional | A level starts, completes or fails. `props.status` = `start` / `complete` / `fail`, `props.level` required, `props.score` optional | Game → Progression |
| `custom` | optional | Anything else. Top-level `name` (1–64 of `A-Z a-z 0-9 _ . : -`) required | Game → Custom events |

### Event fields

| Field | Required | Notes |
|---|---|---|
| `event` | yes | One of the events above |
| `session_id` | yes | Same for every event in a play session (≤128 chars) |
| `event_id` | recommended | Unique per event, 8–64 of `A-Z a-z 0-9 - _` (a UUID). Repeats are stored once |
| `placement` | placement events | The key from the game's Placements tab; unknown keys are rejected |
| `name` | custom events | Your event name |
| `player_id` | recommended | Stable anonymous id. Never an email or real name |
| `platform` | no | `mobile`, `webgl`, `pc`, `console` (default `unknown`) |
| `region` | no | `na`, `emea`, `apac`, `latam` (default `unknown`) |
| `ts` | no | ISO 8601 UTC; defaults to arrival time; more than 5 minutes ahead is set to now |
| `props` | no | Object, ≤4096 bytes of JSON |

### Responses

| Status | Meaning | Client should |
|---|---|---|
| 200 | `{ ok, accepted, duplicates, rejected: [{ index, reason }] }`. Valid events are stored even if others are rejected | Fix rejected events in code |
| 400 | Not JSON, or no `events` array | Fix the request; don't retry |
| 401 | Missing, malformed, unknown or revoked key | Check the key; don't retry |
| 405 | Not GET, POST or OPTIONS | |
| 413 | More than 500 events or 1 MB | Split the batch |
| 429 / 5xx | Busy, or storage failed | Resend the same batch with backoff (5 s → 60 s) |

## SDKs

All SDK files are in [`sdk/`](../sdk) and published with the site at `<site>/sdk/`
(e.g. `https://dgtechbuilder.github.io/melascale/sdk/mela-sdk.js`), with a zip per engine:
`mela-scale-unity.zip`, `mela-scale-unreal.zip`, `mela-scale-godot.zip`, `mela-scale-js.zip`.

### Unity (2019.4+): `sdk/unity/`

Unzip into `Assets/`. No-code: add **Mela Scale Bootstrap** to an object in the first scene and paste the
endpoint and key. Put **Mela Placement** on branded objects (renderers or UI) for automatic impressions and
viewability; call `Interact()` / `Click()` from your code or a UnityEvent.

```csharp
MelaScale.Init("https://<project>.supabase.co/functions/v1/ingest", "msk_…", region: "emea");
MelaScale.SessionStart();
MelaScale.Impression("coastal-market-billboard");
MelaScale.Interaction("coastal-market-billboard");
MelaScale.LevelComplete("world-1", score: 420);
MelaScale.Track("item_crafted", new Dictionary<string, object> { { "item", "hoe" } });
MelaScale.Verify();   // logs "[mela] key OK" with the game's placement keys
```

### Unreal Engine (5.0+): `sdk/unreal/MelaScale/`

Copy to `YourProject/Plugins/MelaScale` and build. Configure in **Project Settings → Plugins → Mela Scale**
(endpoint, key, region; a session starts automatically). Add the **Mela Placement** component to branded
actors. Everything is Blueprint-callable via **Get MelaScaleSubsystem**. From C++ (add `"MelaScale"` to your
module's dependencies):

```cpp
if (UMelaScaleSubsystem* Mela = UMelaScaleSubsystem::Get(this))
{
    Mela->Impression(TEXT("coastal-market-billboard"));
    Mela->Progression(EMelaProgressionStatus::Complete, TEXT("world-1"), 420);
    Mela->TrackEvent(TEXT("item_crafted"), {{TEXT("item"), TEXT("hoe")}});
}
```

### JavaScript / HTML5: `sdk/mela-sdk.js` (or `mela-sdk.mjs` as an ES module)

```html
<script src="mela-sdk.js"></script>
<script>
  const mela = MelaScale.init({ endpoint: "https://<project>.supabase.co/functions/v1/ingest", apiKey: "msk_…", platform: "webgl" });
  mela.observeElement(document.getElementById("banner"), "lobby-banner");     // DOM: automatic
  const billboard = mela.placement("coastal-market-billboard");
  billboard.update(shareOnScreen);   // canvas/WebGL: each frame, 0..1 of it on screen
  billboard.interaction();
  mela.levelComplete("world-1", { score: 420 });
  mela.track("item_crafted", { item: "hoe" });
  mela.verify().then(console.log);
</script>
```

Region is guessed from the time zone unless you pass one. The session ends and the queue is sent with
`sendBeacon` when the page is hidden or closed.

### React: `sdk/react/mela-react.js`

```jsx
import MelaScale from "./mela-scale/mela-sdk.mjs";
import { MelaProvider, usePlacement, useMela } from "./mela-scale/react/mela-react.js";

const mela = MelaScale.init({ endpoint, apiKey, platform: "webgl" });
<MelaProvider client={mela}><App /></MelaProvider>

function Banner() {
  const { ref, interaction } = usePlacement("lobby-banner");   // impressions + viewability
  return <img ref={ref} onClick={() => interaction()} src="/brand/banner.png" alt="" />;
}
```

### Three.js: `sdk/three/mela-three.js`

```js
const placements = createThreeTracker(THREE, mela, camera, { scene, occlusion: true });
placements.track(billboardMesh, "coastal-market-billboard");
renderer.setAnimationLoop(() => { renderer.render(scene, camera); placements.update(); });
placements.interaction(billboardMesh);
```

### Godot 4: `sdk/godot/mela_scale.gd`

Add as an autoload named `MelaScale`, then:

```gdscript
MelaScale.init_sdk("https://<project>.supabase.co/functions/v1/ingest", "msk_…", "", "emea")
MelaScale.impression("coastal-market-billboard")
MelaScale.level_complete("world-1", 420)
MelaScale.track("item_crafted", {"item": "hoe"})
```

### Anything else: plain HTTP

```bash
curl -X POST "https://<project>.supabase.co/functions/v1/ingest" \
  -H "content-type: application/json" -H "x-api-key: msk_…" \
  -d '{"events":[{"event_id":"6f1c2a90-0001","event":"impression","placement":"coastal-market-billboard","session_id":"s-1","platform":"mobile","region":"emea"}]}'
```

## How the SDKs were checked

- The ingest rules (`supabase/functions/_shared/event-spec.js`) and request handling are unit-tested in Node
  and type-checked and run under Deno; migration 0004 was run on Postgres 16 (dedupe, constraint, staff-only reads).
- The JavaScript SDK, React hook and Three.js helper are tested in Node against the real ingest handler and
  in Chromium (impressions, viewability timing, retries, beacons).
- The Unity scripts and the guide's C# samples compile with Mono against stand-ins for the UnityEngine APIs,
  and their JSON passes the ingest rules.
- The Godot autoload ran headless in Godot 4.3 against a local server (batches, a 503 retry, player id kept).
- The Unreal plugin follows UE 5 APIs but was not compiled here (no engine in the build environment);
  build it once in a project before shipping.
