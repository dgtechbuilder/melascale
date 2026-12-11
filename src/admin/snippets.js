/* Integration guides and copy-paste code for every engine, filled with the game's real endpoint,
   key and placement keys. Used by Settings → Developer docs and a game's Connect analytics tab.
   Every call here matches the SDKs in sdk/ exactly; tests/snippets.test.js keeps it that way. */

export const ENGINES = [
  { id: "unity", label: "Unity", lang: "C#" },
  { id: "unreal", label: "Unreal Engine", lang: "C++ / Blueprints" },
  { id: "js", label: "JavaScript / HTML5", lang: "JavaScript" },
  { id: "react", label: "React", lang: "JSX" },
  { id: "three", label: "Three.js", lang: "JavaScript" },
  { id: "godot", label: "Godot", lang: "GDScript" },
  { id: "http", label: "Any engine (HTTP)", lang: "HTTP" },
];

export const KEY_PLACEHOLDER = "msk_your_api_key";
export const ENDPOINT_PLACEHOLDER = "https://<project>.supabase.co/functions/v1/ingest";

/* ctx: { endpoint, key, placements: [{key}], game: { platforms }, sdkBase } */
export function guideContext({ endpoint, key, placements, game, sdkBase }) {
  const platforms = (game && game.platforms) || [];
  return {
    endpoint: endpoint || ENDPOINT_PLACEHOLDER,
    key: key || KEY_PLACEHOLDER,
    p: placements && placements[0] ? placements[0].key : "your-placement-key",
    plat: platforms.includes("webgl") ? "webgl" : platforms[0] || "webgl",
    sdk: (sdkBase || "https://dgtechbuilder.github.io/melascale/sdk/").replace(/\/?$/, "/"),
  };
}

/* One engine's guide: downloads plus numbered steps, each with optional code. */
export function guide(engine, raw) {
  const c = guideContext(raw);
  const G = GUIDES[engine];
  if (!G) throw new Error(`No guide for ${engine}`);
  return G(c);
}

/* The single block shown on a game's Connect tab. */
export function quickSnippet(engine, raw) {
  const g = guide(engine, raw);
  return g.quick;
}

const GUIDES = {
  unity: (c) => ({
    downloads: [{ label: "mela-scale-unity.zip", href: c.sdk + "mela-scale-unity.zip", note: "MelaScale.cs, MelaScaleBootstrap.cs, MelaPlacement.cs" }],
    requirements: "Unity 2019.4 or later. Mobile, desktop, console and WebGL builds.",
    steps: [
      { title: "Add the SDK", text: "Unzip into your project's Assets folder. You get Assets/MelaScale with three scripts and no other dependencies." },
      { title: "Connect it (no code)", text: "In your first scene: GameObject → Create Empty, name it Mela Scale, then Add Component → Mela Scale → Mela Scale Bootstrap. Paste the endpoint and API key below into it and set the region. It survives scene loads, starts a session on launch and ends it on quit." },
      { title: "…or connect it from code", lang: "C#", code:
`using UnityEngine;

public class GameBoot : MonoBehaviour
{
    void Awake()
    {
        MelaScale.Init(
            "${c.endpoint}",
            "${c.key}",
            region: "emea");          // na | emea | apac | latam; platform is detected
        MelaScale.SessionStart();
    }
}` },
      { title: "Measure brand placements automatically", text: `Select the branded object (billboard, vehicle wrap, UI banner) and Add Component → Mela Scale → Mela Placement. Set Placement Key to "${c.p}". It sends the impression and the viewable impression (50% on screen for 1 second) for you, once per session. When the player uses it, call Interact(), or wire a Button's On Click to MelaPlacement.Interact.`, lang: "C#", code:
`// e.g. when the player walks into the stall
void OnTriggerEnter(Collider other)
{
    if (other.CompareTag("Player")) GetComponent<MelaPlacement>().Interact();
}

// or send placement events yourself
MelaScale.Impression("${c.p}");
MelaScale.Viewable("${c.p}", dwellMs: 1200);
MelaScale.Interaction("${c.p}");
MelaScale.Click("${c.p}");                        // opened a brand link or offer
MelaScale.Conversion(4.99, "${c.p}", "USD");      // attributed purchase or sign-up` },
      { title: "Track game progress and your own events", lang: "C#", code:
`using System.Collections.Generic;

MelaScale.LevelStart("world-1");
MelaScale.LevelComplete("world-1", score: 420);
MelaScale.LevelFail("world-1");
MelaScale.Track("item_crafted", new Dictionary<string, object> { { "item", "hoe" }, { "count", 3 } });
MelaScale.Identify("your-anonymous-player-id");   // optional; never an email or real name` },
      { title: "Check it works", text: "Tick Debug on the bootstrap (or call MelaScale.Verify()). The Console shows “[mela] key OK” with your placement keys, and the events appear under Event stream within a few seconds." },
    ],
    quick:
`// Unity: unzip mela-scale-unity.zip into Assets, then
MelaScale.Init("${c.endpoint}", "${c.key}", region: "emea");
MelaScale.SessionStart();

// on a branded object: Add Component → Mela Placement, key "${c.p}"
// or by hand:
MelaScale.Impression("${c.p}");
MelaScale.Viewable("${c.p}");
MelaScale.Interaction("${c.p}");
MelaScale.LevelComplete("world-1", score: 420);`,
  }),

  unreal: (c) => ({
    downloads: [{ label: "mela-scale-unreal.zip", href: c.sdk + "mela-scale-unreal.zip", note: "MelaScale plugin (C++ source, Blueprint-ready)" }],
    requirements: "Unreal Engine 5.0 or later. The plugin is C++ source, so the project needs a C++ toolchain once to build it (Blueprint-only projects: add any C++ class first).",
    steps: [
      { title: "Add the plugin", text: "Unzip into YourProject/Plugins so you have Plugins/MelaScale/MelaScale.uplugin. Regenerate project files and build, or open the editor and let it compile the plugin. Check Edit → Plugins → Analytics → Mela Scale is enabled." },
      { title: "Connect it (no code)", text: "Edit → Project Settings → Plugins → Mela Scale: paste the endpoint and API key, set the region. A session starts with the game instance and ends when it shuts down. This writes to Config/DefaultGame.ini:", lang: "ini", code:
`[/Script/MelaScale.MelaScaleSettings]
Endpoint=${c.endpoint}
ApiKey=${c.key}
Region=emea
bAutoStartSession=True` },
      { title: "Measure brand placements automatically", text: `On the branded actor: Add Component → Mela Placement, set Placement Key to "${c.p}". It sends the impression when the actor first renders on screen and the viewable impression once half of it has stayed on screen for a second, each session. Call Interact (or Click) on the component from your overlap or use event.` },
      { title: "From Blueprints", text: "Right-click → Get MelaScaleSubsystem, then drag off it: Impression, Viewable, Interaction, Click, Conversion, Progression (Start / Complete / Fail), Track Event (name + string map), Identify, Verify Key." },
      { title: "From C++", text: "Add \"MelaScale\" to your game module's dependencies in YourGame.Build.cs:", lang: "C#", code: `PublicDependencyModuleNames.Add("MelaScale");` },
      { lang: "C++", code:
`#include "MelaScaleSubsystem.h"

if (UMelaScaleSubsystem* Mela = UMelaScaleSubsystem::Get(this))
{
    Mela->Impression(TEXT("${c.p}"));
    Mela->Interaction(TEXT("${c.p}"));
    Mela->Conversion(4.99f, TEXT("${c.p}"), TEXT("USD"));
    Mela->Progression(EMelaProgressionStatus::Complete, TEXT("world-1"), 420);
    Mela->TrackEvent(TEXT("item_crafted"), {{TEXT("item"), TEXT("hoe")}});
}` },
      { title: "Check it works", text: "Tick Debug Log in the plugin settings and press Play. The Output Log shows “LogMelaScale: Key OK” with your placement keys, and events appear under Event stream within a few seconds." },
    ],
    quick:
`; Unreal: unzip mela-scale-unreal.zip into YourProject/Plugins, then
; Project Settings → Plugins → Mela Scale (or Config/DefaultGame.ini):
[/Script/MelaScale.MelaScaleSettings]
Endpoint=${c.endpoint}
ApiKey=${c.key}
Region=emea

// On a branded actor: Add Component → Mela Placement, key "${c.p}"
// C++ (or the same nodes in Blueprints via Get MelaScaleSubsystem):
UMelaScaleSubsystem::Get(this)->Progression(EMelaProgressionStatus::Complete, TEXT("world-1"), 420);`,
  }),

  js: (c) => ({
    downloads: [
      { label: "mela-sdk.js", href: c.sdk + "mela-sdk.js", note: "one file, no dependencies, about 6 kB gzipped" },
      { label: "mela-scale-js.zip", href: c.sdk + "mela-scale-js.zip", note: "SDK + ES module + React and Three.js helpers" },
    ],
    requirements: "Any browser game: plain canvas, Phaser, PixiJS, Babylon.js, PlayCanvas, Construct, Unity or Godot web exports with a JS bridge.",
    steps: [
      { title: "Load the SDK and connect", text: "Host mela-sdk.js with your game (or load it from the link below while testing). A session starts with the first event and ends when the tab is hidden or closed; the queue is flushed with sendBeacon so nothing is lost.", lang: "HTML", code:
`<script src="${c.sdk}mela-sdk.js"></script>
<script>
  const mela = MelaScale.init({
    endpoint: "${c.endpoint}",
    apiKey: "${c.key}",
    platform: "${c.plat}",        // mobile | webgl | pc | console
    // region is guessed from the player's time zone; set it to override: "emea"
  });
</script>` },
      { title: "Measure brand placements", text: "For a DOM element (a banner, a video), observeElement does impressions and viewability for you. For anything drawn on a canvas, give the SDK the share of the placement on screen each frame and it applies the same rule: impression on first sight, viewable once 50% has been visible for 1 second, once per session.", lang: "JavaScript", code:
`// DOM element
mela.observeElement(document.getElementById("lobby-banner"), "${c.p}");

// Canvas / WebGL: call every frame with 0..1 of the placement on screen
const billboard = mela.placement("${c.p}");
function onFrame() {
  billboard.update(shareOnScreen(billboardSprite, camera));
}
billboard.interaction();   // the player touched, equipped or used it
billboard.click();         // opened a brand link or offer
mela.conversion({ value: 4.99, currency: "USD" }, "${c.p}");

// Phaser example of the share on screen (any engine: overlap of two rectangles)
function shareOnScreen(sprite, camera) {
  if (!sprite.visible) return 0;
  const b = sprite.getBounds(), v = camera.worldView;
  const w = Math.min(b.right, v.right) - Math.max(b.left, v.left);
  const h = Math.min(b.bottom, v.bottom) - Math.max(b.top, v.top);
  return w > 0 && h > 0 ? (w * h) / (b.width * b.height) : 0;
}` },
      { title: "Track game progress and your own events", lang: "JavaScript", code:
`mela.levelStart("world-1");
mela.levelComplete("world-1", { score: 420 });
mela.levelFail("world-1");
mela.track("item_crafted", { item: "hoe", count: 3 });
mela.identify("your-anonymous-player-id");   // optional; never an email or real name` },
      { title: "Check it works", lang: "JavaScript", text: "Run this in the browser console. Pass debug: true to init to log every batch.", code:
`mela.verify().then(r => console.log(r));
// → { ok: true, api_version: "1.1", game: { title: "…" }, placements: ["${c.p}", …] }` },
    ],
    quick:
`<script src="${c.sdk}mela-sdk.js"></script>
<script>
  const mela = MelaScale.init({
    endpoint: "${c.endpoint}",
    apiKey: "${c.key}",
    platform: "${c.plat}",
  });
  // DOM placement: impressions + viewability automatically
  mela.observeElement(document.getElementById("banner"), "${c.p}");
  // canvas placement: call each frame with 0..1 of it on screen
  const billboard = mela.placement("${c.p}");
  billboard.update(0.8);
  billboard.interaction();
  mela.levelComplete("world-1", { score: 420 });
</script>`,
  }),

  react: (c) => ({
    downloads: [{ label: "mela-scale-js.zip", href: c.sdk + "mela-scale-js.zip", note: "unzip into src/ → src/mela-scale/…" }],
    requirements: "React 16.8 or later (hooks). Works with Vite, Next.js (client components), Create React App and webpack.",
    steps: [
      { title: "Add the files", text: "Unzip mela-scale-js.zip into src/. You get src/mela-scale/mela-sdk.mjs and src/mela-scale/react/mela-react.js. No npm install needed." },
      { title: "Create the client once and provide it", lang: "JSX", code:
`// src/mela.js
import MelaScale from "./mela-scale/mela-sdk.mjs";

export const mela = MelaScale.init({
  endpoint: "${c.endpoint}",
  apiKey: "${c.key}",
  platform: "${c.plat}",
});

// src/main.jsx
import { MelaProvider } from "./mela-scale/react/mela-react.js";
import { mela } from "./mela";

root.render(
  <MelaProvider client={mela}>
    <App />
  </MelaProvider>
);` },
      { title: "Measure a placement with one hook", text: "Pass ref to the branded element. Impressions and viewability (50% on screen for 1 s) are sent for you, once per session.", lang: "JSX", code:
`import { usePlacement } from "./mela-scale/react/mela-react.js";

function LobbyBanner() {
  const { ref, interaction, click } = usePlacement("${c.p}");
  return (
    <a ref={ref} href="https://brand.example" onClick={() => click()}>
      <img src="/brand/banner.png" alt="Brand offer" onMouseEnter={() => interaction()} />
    </a>
  );
}` },
      { title: "Track game progress and your own events", lang: "JSX", code:
`import { useEffect } from "react";
import { useMela } from "./mela-scale/react/mela-react.js";

function LevelResult({ level, score, won }) {
  const mela = useMela();
  useEffect(() => {
    if (won) mela.levelComplete(level, { score });
    else mela.levelFail(level, { score });
  }, [mela, level, score, won]);
  return null;
}

// anywhere: mela.track("item_crafted", { item: "hoe" });` },
      { title: "Check it works", text: "In the browser console: mela.verify().then(console.log). Events appear under Event stream within a few seconds." },
    ],
    quick:
`import MelaScale from "./mela-scale/mela-sdk.mjs";
import { MelaProvider, usePlacement } from "./mela-scale/react/mela-react.js";

const mela = MelaScale.init({ endpoint: "${c.endpoint}", apiKey: "${c.key}", platform: "${c.plat}" });

function Banner() {
  const { ref, interaction } = usePlacement("${c.p}");
  return <img ref={ref} onClick={() => interaction()} src="/brand/banner.png" alt="" />;
}

export default function App() {
  return <MelaProvider client={mela}><Banner /></MelaProvider>;
}`,
  }),

  three: (c) => ({
    downloads: [{ label: "mela-scale-js.zip", href: c.sdk + "mela-scale-js.zip", note: "mela-sdk.mjs + three/mela-three.js" }],
    requirements: "three.js r125 or later. Also works with react-three-fiber (call update() from useFrame).",
    steps: [
      { title: "Connect and track meshes", text: "Unzip mela-scale-js.zip next to your code. track() a mesh with its placement key and call update() once per frame after rendering. The helper projects the mesh's bounds through the camera and sends the impression and viewable impression for you. With occlusion on, a wall in front of the billboard means it isn't counted.", lang: "JavaScript", code:
`import * as THREE from "three";
import MelaScale from "./mela-scale/mela-sdk.mjs";
import { createThreeTracker } from "./mela-scale/three/mela-three.js";

const mela = MelaScale.init({
  endpoint: "${c.endpoint}",
  apiKey: "${c.key}",
  platform: "webgl",
});

const placements = createThreeTracker(THREE, mela, camera, { scene, occlusion: true });
placements.track(billboardMesh, "${c.p}");

renderer.setAnimationLoop(() => {
  renderer.render(scene, camera);
  placements.update();
});

// in your pointer/raycast handler, when the player uses it:
placements.interaction(billboardMesh);` },
      { title: "react-three-fiber", lang: "JSX", code:
`import * as THREE from "three";
import { useMemo, useEffect } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { createThreeTracker } from "./mela-scale/three/mela-three.js";
import { mela } from "./mela";

function TrackedBillboard({ mesh }) {
  const { camera, scene } = useThree();
  const tracker = useMemo(() => createThreeTracker(THREE, mela, camera, { scene }), [camera, scene]);
  useEffect(() => { if (mesh.current) tracker.track(mesh.current, "${c.p}"); }, [tracker, mesh]);
  useFrame(() => tracker.update());
  return null;
}` },
      { title: "Track game progress and your own events", lang: "JavaScript", code:
`mela.levelComplete("world-1", { score: 420 });
mela.track("item_crafted", { item: "hoe" });` },
      { title: "Check it works", text: "mela.verify().then(console.log) in the console, then watch Event stream." },
    ],
    quick:
`import * as THREE from "three";
import MelaScale from "./mela-scale/mela-sdk.mjs";
import { createThreeTracker } from "./mela-scale/three/mela-three.js";

const mela = MelaScale.init({ endpoint: "${c.endpoint}", apiKey: "${c.key}", platform: "webgl" });
const placements = createThreeTracker(THREE, mela, camera, { scene, occlusion: true });
placements.track(billboardMesh, "${c.p}");
renderer.setAnimationLoop(() => { renderer.render(scene, camera); placements.update(); });`,
  }),

  godot: (c) => ({
    downloads: [{ label: "mela-scale-godot.zip", href: c.sdk + "mela-scale-godot.zip", note: "addons/mela_scale/mela_scale.gd" }],
    requirements: "Godot 4.x, every export platform (desktop, mobile, web).",
    steps: [
      { title: "Add the autoload", text: "Unzip into your project folder, then Project → Project Settings → Globals → Autoload: add res://addons/mela_scale/mela_scale.gd with the name MelaScale. On desktop it holds the window open up to 3 seconds on close so the last events get sent." },
      { title: "Connect it", lang: "GDScript", code:
`# in your main scene
func _ready() -> void:
	MelaScale.init_sdk(
		"${c.endpoint}",
		"${c.key}",
		"",        # platform: "" = detect (mobile, webgl, pc, console)
		"emea")    # na | emea | apac | latam
	MelaScale.session_start()` },
      { title: "Measure brand placements", text: "Add a VisibleOnScreenNotifier3D (or 2D) under the branded node and this script to the node. It sends the impression when it first appears and the viewable impression after a second on screen.", lang: "GDScript", code:
`extends Node3D

const PLACEMENT := "${c.p}"
@onready var notifier: VisibleOnScreenNotifier3D = $VisibleOnScreenNotifier3D
var _impressed := false
var _viewed := false

func _ready() -> void:
	notifier.screen_entered.connect(_on_screen_entered)

func _on_screen_entered() -> void:
	if not _impressed:
		_impressed = true
		MelaScale.impression(PLACEMENT)
	if _viewed:
		return
	await get_tree().create_timer(1.0).timeout
	if notifier.is_on_screen() and not _viewed:
		_viewed = true
		MelaScale.viewable(PLACEMENT, 1000)

func use() -> void:   # call when the player uses it
	MelaScale.interaction(PLACEMENT)` },
      { title: "Track game progress and your own events", lang: "GDScript", code:
`MelaScale.level_start("world-1")
MelaScale.level_complete("world-1", 420)
MelaScale.level_fail("world-1")
MelaScale.track("item_crafted", {"item": "hoe", "count": 3})
MelaScale.conversion(4.99, "${c.p}", "USD")` },
      { title: "Check it works", text: "Set MelaScale.debug = true before init_sdk: the Output panel prints each batch the server accepts. Events appear under Event stream within a few seconds." },
    ],
    quick:
`# Godot 4: autoload res://addons/mela_scale/mela_scale.gd as MelaScale, then
MelaScale.init_sdk("${c.endpoint}", "${c.key}", "", "emea")
MelaScale.session_start()
MelaScale.impression("${c.p}")
MelaScale.viewable("${c.p}", 1000)
MelaScale.interaction("${c.p}")
MelaScale.level_complete("world-1", 420)`,
  }),

  http: (c) => ({
    downloads: [],
    requirements: "Anything that can send HTTPS: GameMaker, Defold, Cocos, Roblox (HttpService, from the server), Flutter, native iOS/Android, or your game server.",
    steps: [
      { title: "Send a batch", text: "POST JSON with the key in the x-api-key header. Send up to 500 events per request, every few seconds rather than one request per event. Give each event a unique event_id (a UUID) so a retried batch is stored once.", lang: "bash", code:
`curl -X POST "${c.endpoint}" \\
  -H "content-type: application/json" \\
  -H "x-api-key: ${c.key}" \\
  -d '{
    "events": [
      { "event_id": "6f1c2a90-0001", "event": "session_start", "session_id": "s-123", "player_id": "p-42", "platform": "${c.plat}", "region": "emea" },
      { "event_id": "6f1c2a90-0002", "event": "impression", "placement": "${c.p}", "session_id": "s-123", "player_id": "p-42", "platform": "${c.plat}", "region": "emea" },
      { "event_id": "6f1c2a90-0003", "event": "progression", "session_id": "s-123", "player_id": "p-42", "props": { "status": "complete", "level": "world-1", "score": 420 } },
      { "event_id": "6f1c2a90-0004", "event": "custom", "name": "item_crafted", "session_id": "s-123", "player_id": "p-42", "props": { "item": "hoe" } },
      { "event_id": "6f1c2a90-0005", "event": "session_end", "session_id": "s-123", "player_id": "p-42", "props": { "duration_sec": 640 } }
    ]
  }'

# → { "ok": true, "accepted": 5, "duplicates": 0, "rejected": [] }` },
      { title: "Check a key", lang: "bash", code:
`curl "${c.endpoint}" -H "x-api-key: ${c.key}"

# → { "ok": true, "api_version": "1.1", "game": { "id": "…", "title": "…" }, "placements": ["${c.p}", …] }` },
      { title: "Retry rules", text: "Network error, 5xx or 429: keep the batch and resend it later with backoff (5 s, 10 s, … up to 60 s), unchanged, so the event_ids match. 400, 401 or 413: don't resend; fix the request. A 200 can still list rejected events by index with a reason; the rest were stored." },
    ],
    quick:
`curl -X POST "${c.endpoint}" \\
  -H "content-type: application/json" \\
  -H "x-api-key: ${c.key}" \\
  -d '{
    "events": [
      { "event_id": "6f1c2a90-0001", "event": "session_start", "session_id": "s-123", "player_id": "p-42", "platform": "${c.plat}", "region": "emea" },
      { "event_id": "6f1c2a90-0002", "event": "impression", "placement": "${c.p}", "session_id": "s-123", "player_id": "p-42", "platform": "${c.plat}", "region": "emea" },
      { "event_id": "6f1c2a90-0003", "event": "progression", "session_id": "s-123", "props": { "status": "complete", "level": "world-1" } }
    ]
  }'`,
  }),
};

/* What each event feeds in the dashboards. */
export const EVENT_FEEDS = {
  session_start: "Sessions, daily players, platforms and regions (game analytics, partner pages)",
  session_end: "Play time and average session length",
  impression: "Impressions and reach for the brand's campaign",
  viewable: "Viewable impressions, viewability rate, reach",
  interaction: "Interactions and engagement rate",
  click: "Brand clicks and the conversion funnel",
  conversion: "Conversions, cost per conversion, ROI",
  progression: "Level starts, completion and fail rates (game analytics → Progression)",
  custom: "Custom event counts and players (game analytics → Custom events)",
};
