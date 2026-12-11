// Mela Scale Unity SDK v1.1.0. Works on mobile, desktop, console and WebGL builds (Unity 2019.4+).
// Copy the sdk/unity folder into Assets/MelaScale. Easiest start: add the MelaScaleBootstrap component
// to an object in your first scene and paste the endpoint and API key into it. Or from code:
//
//   MelaScale.Init(endpoint, apiKey);                       // platform detected, region from settings
//   MelaScale.Impression("coastal-market-billboard");       // a session starts on the first event
//   MelaScale.Viewable("coastal-market-billboard");
//   MelaScale.Interaction("coastal-market-billboard");
//   MelaScale.LevelComplete("world-1", score: 420);
//   MelaScale.Track("item_crafted", new Dictionary<string, object> { { "item", "hoe" } });
//
// Or put a MelaPlacement component on a branded object: it sends impressions and viewable
// impressions for you. Events are queued and posted in batches (every 5 s, or at 50 events).
// Each event has an event_id, so a batch resent after a network error is stored once.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using UnityEngine;
using UnityEngine.Networking;

public static class MelaScale
{
    public const string Version = "1.1.0";

    struct Ev
    {
        public string Id, Event, Placement, Name, SessionId, PlayerId, Platform, Region, Ts, PropsJson;
    }

    static string _endpoint, _apiKey, _platform = "mobile", _region = "unknown", _playerId, _sessionId;
    static float _sessionStartedAt;
    static int _sessionNumber;
    static readonly List<Ev> Queue = new List<Ev>();
    static Runner _runner;
    static bool _sending;
    static float _backoff;
    const int BatchSize = 50;
    const int MaxQueue = 2000;
    const float FlushSeconds = 5f;

    /// <summary>Log every send to the console.</summary>
    public static bool Debug;
    public static bool IsInitialized { get { return _endpoint != null; } }
    public static string SessionId { get { return _sessionId; } }
    public static string PlayerId { get { return _playerId; } }
    /// <summary>Goes up by one each time a session starts. MelaPlacement uses it to count afresh.</summary>
    public static int SessionNumber { get { return _sessionNumber; } }

    /// <param name="platform">mobile, webgl, pc or console. Leave null to detect it.</param>
    /// <param name="region">na, emea, apac or latam. Leave null for "unknown".</param>
    public static void Init(string endpoint, string apiKey, string platform = null, string region = null)
    {
        if (string.IsNullOrEmpty(endpoint) || string.IsNullOrEmpty(apiKey))
        {
            UnityEngine.Debug.LogError("[mela] Init needs the endpoint and API key from Mela Scale → Settings → API keys");
            return;
        }
        _endpoint = endpoint.Trim();
        _apiKey = apiKey.Trim();
        _platform = string.IsNullOrEmpty(platform) ? DetectPlatform() : platform;
        _region = string.IsNullOrEmpty(region) ? "unknown" : region;
        if (string.IsNullOrEmpty(_playerId))
        {
            _playerId = PlayerPrefs.GetString("mela-scale.player", "");
            if (string.IsNullOrEmpty(_playerId))
            {
                _playerId = Guid.NewGuid().ToString();
                PlayerPrefs.SetString("mela-scale.player", _playerId);
                PlayerPrefs.Save();
            }
        }
        if (_runner == null)
        {
            var go = new GameObject("MelaScaleRunner") { hideFlags = HideFlags.HideAndDontSave };
            UnityEngine.Object.DontDestroyOnLoad(go);
            _runner = go.AddComponent<Runner>();
        }
    }

    public static string DetectPlatform()
    {
        if (Application.platform == RuntimePlatform.WebGLPlayer) return "webgl";
        if (Application.isMobilePlatform) return "mobile";
        if (Application.isConsolePlatform) return "console";
        return "pc";
    }

    /// <summary>Your own anonymous player id (never an email or real name).</summary>
    public static void Identify(string playerId)
    {
        if (!string.IsNullOrEmpty(playerId)) _playerId = playerId.Length > 128 ? playerId.Substring(0, 128) : playerId;
    }
    public static void SetRegion(string region) { _region = region; }
    public static void SetPlatform(string platform) { _platform = platform; }

    // ── sessions (optional: the first event starts one, quitting ends it) ──
    public static void SessionStart()
    {
        if (_sessionId != null) SessionEnd();
        StartSession();
    }

    public static void SessionEnd()
    {
        if (_sessionId == null) return;
        var seconds = Mathf.RoundToInt(Time.realtimeSinceStartup - _sessionStartedAt);
        Track("session_end", null, null, "{\"duration_sec\":" + seconds.ToString(CultureInfo.InvariantCulture) + "}");
        _sessionId = null;
        Flush();
    }

    // ── brand placements: the key from the game's Placements tab in Mela Scale ──
    public static void Impression(string placement) { Track("impression", placement, null, null); }
    public static void Viewable(string placement, int dwellMs = 1000)
    {
        Track("viewable", placement, null, "{\"dwell_ms\":" + dwellMs.ToString(CultureInfo.InvariantCulture) + "}");
    }
    public static void Interaction(string placement, IDictionary<string, object> props = null) { Track("interaction", placement, null, ToJson(props)); }
    public static void Click(string placement, IDictionary<string, object> props = null) { Track("click", placement, null, ToJson(props)); }
    public static void Conversion(double value = 0, string placement = null, string currency = null)
    {
        var props = new Dictionary<string, object> { { "value", value } };
        if (!string.IsNullOrEmpty(currency)) props["currency"] = currency;
        Track("conversion", placement, null, ToJson(props));
    }

    // ── game progress ──
    public static void LevelStart(string level) { Progression("start", level, null); }
    public static void LevelComplete(string level, int? score = null) { Progression("complete", level, score); }
    public static void LevelFail(string level, int? score = null) { Progression("fail", level, score); }
    /// <param name="status">start, complete or fail</param>
    public static void Progression(string status, string level, int? score = null, IDictionary<string, object> props = null)
    {
        var p = props != null ? new Dictionary<string, object>(props) : new Dictionary<string, object>();
        p["status"] = status;
        p["level"] = level;
        if (score.HasValue) p["score"] = score.Value;
        Track("progression", null, null, ToJson(p));
    }

    /// <summary>Anything else. name: 1-64 of a-z A-Z 0-9 _ . : - (e.g. "item_crafted").</summary>
    public static void Track(string name, IDictionary<string, object> props = null, string placement = null)
    {
        Track("custom", placement, name, ToJson(props));
    }

    static void StartSession()
    {
        _sessionId = Guid.NewGuid().ToString();
        _sessionNumber++;
        _sessionStartedAt = Time.realtimeSinceStartup;
        Track("session_start", null, null, null);
    }

    static void Track(string ev, string placement, string name, string propsJson)
    {
        if (_endpoint == null) { UnityEngine.Debug.LogWarning("[mela] Call MelaScale.Init first (or add MelaScaleBootstrap to your first scene)"); return; }
        if (_sessionId == null && ev != "session_start") StartSession();
        Queue.Add(new Ev
        {
            Id = Guid.NewGuid().ToString("N"),
            Event = ev,
            Placement = string.IsNullOrEmpty(placement) ? null : placement,
            Name = name,
            SessionId = _sessionId,
            PlayerId = _playerId,
            Platform = _platform,
            Region = _region,
            Ts = DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture),
            PropsJson = propsJson ?? "{}",
        });
        if (Queue.Count > MaxQueue) Queue.RemoveRange(0, Queue.Count - MaxQueue);
        if (Queue.Count >= BatchSize && _backoff <= 0f) Flush();
    }

    /// <summary>Send what's queued now.</summary>
    public static void Flush()
    {
        if (Queue.Count == 0 || _runner == null || _sending) return;
        var batch = Queue.GetRange(0, Math.Min(Queue.Count, 500));
        Queue.RemoveRange(0, batch.Count);
        _sending = true;
        _runner.StartCoroutine(Post(batch));
    }

    /// <summary>Checks the key: logs the game and its placement keys, or the error.</summary>
    public static void Verify(Action<bool, string> done = null)
    {
        if (_runner == null) { if (done != null) done(false, "Call MelaScale.Init first"); return; }
        _runner.StartCoroutine(VerifyRoutine(done));
    }

    static IEnumerator VerifyRoutine(Action<bool, string> done)
    {
        using (var req = UnityWebRequest.Get(_endpoint))
        {
            req.SetRequestHeader("x-api-key", _apiKey);
            yield return req.SendWebRequest();
            var ok = req.responseCode == 200;
            var text = req.downloadHandler != null ? req.downloadHandler.text : req.error;
            if (ok) UnityEngine.Debug.Log("[mela] key OK: " + text);
            else UnityEngine.Debug.LogWarning("[mela] key check failed (" + req.responseCode + "): " + text);
            if (done != null) done(ok, text);
        }
    }

    static IEnumerator Post(List<Ev> batch)
    {
        var sb = new StringBuilder("{\"events\":[");
        for (int i = 0; i < batch.Count; i++)
        {
            var e = batch[i];
            if (i > 0) sb.Append(',');
            sb.Append("{\"event_id\":").Append(Esc(e.Id))
              .Append(",\"event\":").Append(Esc(e.Event));
            if (e.Placement != null) sb.Append(",\"placement\":").Append(Esc(e.Placement));
            if (e.Name != null) sb.Append(",\"name\":").Append(Esc(e.Name));
            sb.Append(",\"session_id\":").Append(Esc(e.SessionId))
              .Append(",\"player_id\":").Append(Esc(e.PlayerId))
              .Append(",\"platform\":").Append(Esc(e.Platform))
              .Append(",\"region\":").Append(Esc(e.Region))
              .Append(",\"ts\":").Append(Esc(e.Ts))
              .Append(",\"props\":").Append(e.PropsJson)
              .Append('}');
        }
        sb.Append("]}");
        using (var req = new UnityWebRequest(_endpoint, "POST"))
        {
            req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(sb.ToString()));
            req.downloadHandler = new DownloadHandlerBuffer();
            req.SetRequestHeader("content-type", "application/json");
            req.SetRequestHeader("x-api-key", _apiKey);
            yield return req.SendWebRequest();
            _sending = false;
            var code = req.responseCode;
            var body = req.downloadHandler != null ? req.downloadHandler.text : "";
            if (code == 0 || code >= 500 || code == 429)
            {
                // Network error or server busy: put the batch back and retry with backoff (5 s … 60 s).
                // event_ids make the resend safe if the first attempt did arrive.
                Queue.InsertRange(0, batch);
                if (Queue.Count > MaxQueue) Queue.RemoveRange(MaxQueue, Queue.Count - MaxQueue);
                _backoff = Mathf.Min(_backoff > 0f ? _backoff * 2f : FlushSeconds, 60f);
                if (Debug) UnityEngine.Debug.LogWarning("[mela] send failed (" + (code == 0 ? req.error : code.ToString(CultureInfo.InvariantCulture)) + "), retrying in " + _backoff + " s");
            }
            else
            {
                _backoff = 0f;
                if (code == 401) UnityEngine.Debug.LogWarning("[mela] API key rejected: " + body + ". Events dropped. Check the key in Mela Scale → Settings → API keys.");
                else if (code >= 400) UnityEngine.Debug.LogWarning("[mela] batch refused (" + code + "): " + body + ". Events dropped.");
                else if (body.Contains("\"reason\"")) UnityEngine.Debug.LogWarning("[mela] some events were rejected: " + body);
                else if (Debug) UnityEngine.Debug.Log("[mela] " + body);
            }
        }
    }

    // ── tiny JSON writer for props (string, bool, numbers, null; anything else as its string) ──
    static string ToJson(IDictionary<string, object> props)
    {
        if (props == null || props.Count == 0) return "{}";
        var sb = new StringBuilder("{");
        var first = true;
        foreach (var kv in props)
        {
            if (!first) sb.Append(',');
            first = false;
            sb.Append(Esc(kv.Key)).Append(':').Append(Value(kv.Value));
        }
        return sb.Append('}').ToString();
    }

    static string Value(object v)
    {
        if (v == null) return "null";
        if (v is string) return Esc((string)v);
        if (v is bool) return (bool)v ? "true" : "false";
        if (v is float)
        {
            var f = (float)v;
            return float.IsNaN(f) || float.IsInfinity(f) ? "null" : f.ToString("R", CultureInfo.InvariantCulture);
        }
        if (v is double)
        {
            var d = (double)v;
            return double.IsNaN(d) || double.IsInfinity(d) ? "null" : d.ToString("R", CultureInfo.InvariantCulture);
        }
        if (v is int || v is long || v is short || v is byte || v is uint || v is ulong || v is ushort || v is sbyte || v is decimal)
            return Convert.ToString(v, CultureInfo.InvariantCulture);
        return Esc(Convert.ToString(v, CultureInfo.InvariantCulture));
    }

    static string Esc(string s)
    {
        if (s == null) return "null";
        var sb = new StringBuilder("\"");
        foreach (var c in s)
        {
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                    else sb.Append(c);
                    break;
            }
        }
        return sb.Append('"').ToString();
    }

    class Runner : MonoBehaviour
    {
        float _next;
        void Update()
        {
            if (Time.realtimeSinceStartup < _next) return;
            _next = Time.realtimeSinceStartup + (_backoff > 0f ? _backoff : FlushSeconds);
            Flush();
        }
        void OnApplicationPause(bool paused) { if (paused) Flush(); }
        void OnApplicationQuit() { SessionEnd(); }
    }
}
