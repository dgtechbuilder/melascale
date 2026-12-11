# Mela Scale for Godot 4. Add this file as an autoload named MelaScale
# (Project → Project Settings → Globals → Autoload), then:
#
#   MelaScale.init_sdk("https://<project>.supabase.co/functions/v1/ingest", "msk_…", "", "emea")
#   MelaScale.impression("coastal-market-billboard")     # a session starts on the first event
#   MelaScale.viewable("coastal-market-billboard", 1200)
#   MelaScale.interaction("coastal-market-billboard")
#   MelaScale.level_complete("world-1", 420)
#   MelaScale.track("item_crafted", {"item": "hoe"})
#
# Events are queued and posted in batches (every 5 s, or at 50 events). Each event has an
# event_id, so a batch resent after a network error is stored once.
extends Node

const VERSION := "1.1.0"
const BATCH_SIZE := 50
const MAX_BATCH := 500
const MAX_QUEUE := 2000
const FLUSH_SECONDS := 5.0
const SAVE_PATH := "user://mela_scale.cfg"

var debug := false
## Hold the window open (up to 3 s) on close so the last events and session_end get sent.
## Only applies when your game leaves SceneTree.auto_accept_quit on; set false before _ready to opt out.
var handle_quit := true
var endpoint := ""
var api_key := ""
var platform := "pc"
var region := "unknown"
var player_id := ""
var session_id := ""
var session_number := 0

var _queue: Array = []
var _sending := false
var _backoff := 0.0
var _session_started_ms := 0
var _timer: Timer
var _http: HTTPRequest
var _batch: Array = []
var _we_handle_quit := false


func _ready() -> void:
	player_id = _load_player_id()
	_timer = Timer.new()
	_timer.wait_time = FLUSH_SECONDS
	_timer.autostart = true
	_timer.timeout.connect(_on_timer)
	add_child(_timer)
	_http = HTTPRequest.new()
	_http.timeout = 20.0
	_http.request_completed.connect(_on_request_completed)
	add_child(_http)
	if handle_quit and get_tree().auto_accept_quit:
		get_tree().auto_accept_quit = false
		_we_handle_quit = true


## p_platform: mobile, webgl, pc or console ("" = detect). p_region: na, emea, apac or latam.
func init_sdk(p_endpoint: String, p_api_key: String, p_platform: String = "", p_region: String = "") -> void:
	endpoint = p_endpoint.strip_edges()
	api_key = p_api_key.strip_edges()
	platform = p_platform if p_platform != "" else detect_platform()
	region = p_region if p_region != "" else "unknown"
	if endpoint == "" or api_key == "":
		push_warning("[mela] init_sdk needs the endpoint and API key from Mela Scale → Settings → API keys")


func is_configured() -> bool:
	return endpoint != "" and api_key != ""


static func detect_platform() -> String:
	if OS.has_feature("web"):
		return "webgl"
	if OS.has_feature("mobile"):
		return "mobile"
	if OS.has_feature("pc"):
		return "pc"
	return "console"


## Your own anonymous player id (never an email or real name).
func identify(p_player_id: String) -> void:
	if p_player_id != "":
		player_id = p_player_id.left(128)


# ── sessions (optional: the first event starts one, closing the game ends it) ──
func session_start() -> void:
	if session_id != "":
		session_end()
	_start_session()


func session_end() -> void:
	if session_id == "":
		return
	var seconds := int(round((Time.get_ticks_msec() - _session_started_ms) / 1000.0))
	_enqueue("session_end", "", "", {"duration_sec": seconds})
	session_id = ""
	flush()


# ── brand placements: the key from the game's Placements tab in Mela Scale ──
func impression(placement: String) -> void:
	_enqueue("impression", placement, "", {})

func viewable(placement: String, dwell_ms: int = 1000) -> void:
	_enqueue("viewable", placement, "", {"dwell_ms": dwell_ms})

func interaction(placement: String, props: Dictionary = {}) -> void:
	_enqueue("interaction", placement, "", props)

func click(placement: String, props: Dictionary = {}) -> void:
	_enqueue("click", placement, "", props)

func conversion(value: float = 0.0, placement: String = "", currency: String = "") -> void:
	var props := {"value": value}
	if currency != "":
		props["currency"] = currency
	_enqueue("conversion", placement, "", props)


# ── game progress ──
func level_start(level: String) -> void:
	progression("start", level)

func level_complete(level: String, score: int = -1) -> void:
	progression("complete", level, score)

func level_fail(level: String, score: int = -1) -> void:
	progression("fail", level, score)

## status: "start", "complete" or "fail". score < 0 = no score.
func progression(status: String, level: String, score: int = -1, props: Dictionary = {}) -> void:
	var p := props.duplicate()
	p["status"] = status
	p["level"] = level
	if score >= 0:
		p["score"] = score
	_enqueue("progression", "", "", p)


## Anything else. name: 1-64 of a-z A-Z 0-9 _ . : - (e.g. "item_crafted").
func track(event_name: String, props: Dictionary = {}, placement: String = "") -> void:
	_enqueue("custom", placement, event_name, props)


## Send what's queued now.
func flush() -> void:
	if _sending or _queue.is_empty() or not is_configured() or _http == null:
		return
	var n: int = min(_queue.size(), MAX_BATCH)
	_batch = _queue.slice(0, n)
	_queue = _queue.slice(n)
	var headers := PackedStringArray(["Content-Type: application/json", "x-api-key: " + api_key])
	var err := _http.request(endpoint, headers, HTTPClient.METHOD_POST, JSON.stringify({"events": _batch}))
	if err != OK:
		_retry("request error %d" % err)
		return
	_sending = true


func _start_session() -> void:
	session_id = _uuid()
	session_number += 1
	_session_started_ms = Time.get_ticks_msec()
	_enqueue("session_start", "", "", {})


func _enqueue(event: String, placement: String, event_name: String, props: Dictionary) -> void:
	if not is_configured():
		if debug:
			push_warning("[mela] call MelaScale.init_sdk first; %s dropped" % event)
		return
	if session_id == "" and event != "session_start":
		_start_session()
	var e := {
		"event_id": _uuid(),
		"event": event,
		"session_id": session_id,
		"player_id": player_id,
		"platform": platform,
		"region": region,
		"ts": Time.get_datetime_string_from_system(true) + "Z",
		"props": props,
	}
	if placement != "":
		e["placement"] = placement
	if event_name != "":
		e["name"] = event_name
	_queue.append(e)
	if _queue.size() > MAX_QUEUE:
		_queue = _queue.slice(_queue.size() - MAX_QUEUE)
	if _queue.size() >= BATCH_SIZE and _backoff <= 0.0:
		flush()


func _on_timer() -> void:
	flush()


func _on_request_completed(result: int, code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	_sending = false
	var text := body.get_string_from_utf8()
	if result != HTTPRequest.RESULT_SUCCESS or code == 0 or code >= 500 or code == 429:
		_retry("result %d, HTTP %d" % [result, code])
		return
	_backoff = 0.0
	_timer.wait_time = FLUSH_SECONDS
	if code == 401:
		push_warning("[mela] API key rejected: %s. Events dropped. Check the key in Mela Scale → Settings → API keys." % text)
	elif code >= 400:
		push_warning("[mela] batch refused (%d): %s. Events dropped." % [code, text])
	elif text.contains("\"reason\""):
		push_warning("[mela] some events were rejected: " + text)
	elif debug:
		print("[mela] sent %d events: %s" % [_batch.size(), text])
	_batch = []
	if not _queue.is_empty() and _queue.size() >= BATCH_SIZE:
		flush()


# Network error or server busy: put the batch back and retry with backoff (5 s … 60 s).
func _retry(why: String) -> void:
	_queue = _batch + _queue
	_batch = []
	if _queue.size() > MAX_QUEUE:
		_queue = _queue.slice(0, MAX_QUEUE)
	_backoff = min(_backoff * 2.0 if _backoff > 0.0 else FLUSH_SECONDS, 60.0)
	_timer.start(_backoff)
	if debug:
		push_warning("[mela] send failed (%s), retrying in %d s" % [why, int(_backoff)])


## End the session and wait (up to timeout_sec) until everything queued is sent.
func shutdown(timeout_sec: float = 3.0) -> void:
	session_end()
	var deadline := Time.get_ticks_msec() + int(timeout_sec * 1000.0)
	while (_sending or not _queue.is_empty()) and is_configured() and Time.get_ticks_msec() < deadline:
		if not _sending:
			flush()
		await get_tree().process_frame


func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_CLOSE_REQUEST:
		if _we_handle_quit:
			await shutdown()
			get_tree().quit()
		else:
			session_end()
	elif what == NOTIFICATION_APPLICATION_PAUSED or what == NOTIFICATION_APPLICATION_FOCUS_OUT:
		flush()


func _uuid() -> String:
	var b := Crypto.new().generate_random_bytes(16)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	var h := b.hex_encode()
	return "%s-%s-%s-%s-%s" % [h.substr(0, 8), h.substr(8, 4), h.substr(12, 4), h.substr(16, 4), h.substr(20, 12)]


func _load_player_id() -> String:
	var cfg := ConfigFile.new()
	if cfg.load(SAVE_PATH) == OK:
		var saved := str(cfg.get_value("mela_scale", "player_id", ""))
		if saved != "":
			return saved
	var id := _uuid()
	cfg.set_value("mela_scale", "player_id", id)
	cfg.save(SAVE_PATH)
	return id
