/*! Mela Scale JavaScript SDK v1.1.0 — WebGL / HTML5 / React / Three.js games. No dependencies.
 *
 *   <script src="mela-sdk.js"></script>                       → window.MelaScale
 *   import MelaScale from "./mela-sdk.mjs";                    → ES module (Vite, webpack, Next.js…)
 *
 *   const mela = MelaScale.init({ endpoint, apiKey });         // platform "webgl", region from the time zone
 *   mela.impression("coastal-market-billboard");               // a session starts on the first event
 *   mela.viewable("coastal-market-billboard", { dwell_ms: 1200 });
 *   mela.interaction("coastal-market-billboard");
 *   mela.levelComplete("world-1", { score: 420 });
 *   mela.track("item_crafted", { item: "hoe" });
 *   mela.observeElement(document.querySelector("#banner"), "lobby-banner");  // DOM: impressions + viewability for you
 *   mela.placement("coastal-market-billboard").update(visibleFraction);      // canvas/3D: call each frame
 *
 * Events are queued and posted in batches (every 5 s, or at 50 events). Each event carries an
 * event_id, so a batch that is retried after a network error is stored once. The session ends
 * (and the queue is flushed with sendBeacon) when the page is hidden or closed.
 */
(function (root, factory) {
  // A global on purpose (no module.exports): the same file then works from a <script> tag, from
  // mela-sdk.mjs and inside any bundler, whatever the host package's module type.
  if (root && !root.MelaScale) root.MelaScale = factory(root);
})(typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : this, function (root) {
  "use strict";

  var VERSION = "1.1.0";
  var PLATFORMS = ["mobile", "webgl", "pc", "console"];
  var REGIONS = ["na", "emea", "apac", "latam"];
  var MAX_QUEUE = 2000;
  var MAX_BATCH = 500;

  function uuid() {
    if (root.crypto && typeof root.crypto.randomUUID === "function") return root.crypto.randomUUID();
    var b = new Uint8Array(16);
    if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(b);
    else for (var i = 0; i < 16; i++) b[i] = (Math.random() * 256) | 0;
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = [];
    for (var j = 0; j < 16; j++) h.push((b[j] + 0x100).toString(16).slice(1));
    return h.slice(0, 4).join("") + "-" + h.slice(4, 6).join("") + "-" + h.slice(6, 8).join("") + "-" + h.slice(8, 10).join("") + "-" + h.slice(10).join("");
  }

  /* Stable anonymous id for this browser. Never an email or a real name. */
  function storedPlayerId(storage) {
    var k = "mela-scale.player";
    try {
      var v = storage.getItem(k);
      if (!v) { v = uuid(); storage.setItem(k, v); }
      return v;
    } catch (e) { return uuid(); }
  }

  var MIDDLE_EAST = ["Dubai", "Riyadh", "Qatar", "Kuwait", "Bahrain", "Muscat", "Aden", "Baghdad", "Tehran", "Jerusalem",
    "Tel_Aviv", "Beirut", "Amman", "Damascus", "Nicosia", "Famagusta", "Tbilisi", "Yerevan", "Baku", "Gaza", "Hebron"];
  var NORTH_AMERICA = ["New_York", "Chicago", "Denver", "Los_Angeles", "Phoenix", "Anchorage", "Juneau", "Sitka", "Nome",
    "Yakutat", "Metlakatla", "Adak", "Boise", "Detroit", "Menominee", "Toronto", "Vancouver", "Edmonton", "Winnipeg", "Regina",
    "Swift_Current", "Halifax", "Glace_Bay", "Moncton", "Goose_Bay", "St_Johns", "Whitehorse", "Dawson", "Dawson_Creek",
    "Fort_Nelson", "Creston", "Yellowknife", "Inuvik", "Cambridge_Bay", "Rankin_Inlet", "Resolute", "Iqaluit", "Atikokan",
    "Blanc-Sablon", "Nipigon", "Thunder_Bay", "Rainy_River", "Pangnirtung", "Indiana", "Kentucky", "North_Dakota", "Louisville"];

  /* Best guess at the reporting region from an IANA time zone ("Africa/Nairobi" → "emea"). */
  function guessRegion(timeZone) {
    var tz = timeZone;
    if (tz === undefined) {
      try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { tz = ""; }
    }
    tz = String(tz || "");
    var parts = tz.split("/");
    var area = parts[0], city = parts[1] || "";
    if (area === "Africa" || area === "Europe") return "emea";
    if (area === "Asia") return MIDDLE_EAST.indexOf(city) >= 0 ? "emea" : "apac";
    if (area === "Australia" || area === "Pacific" || area === "Antarctica") return "apac";
    if (area === "US" || area === "Canada") return "na";
    if (area === "America") return NORTH_AMERICA.indexOf(city) >= 0 ? "na" : "latam";
    if (area === "Brazil" || area === "Mexico" || area === "Chile") return "latam";
    if (area === "Indian") return ["Maldives", "Chagos", "Christmas", "Cocos"].indexOf(city) >= 0 ? "apac" : "emea";
    if (area === "Atlantic") return city === "Bermuda" ? "na" : city === "Stanley" || city === "South_Georgia" ? "latam" : "emea";
    return "unknown";
  }

  /* Viewability for one placement: an impression the first time any of it is on screen in a session,
     a viewable impression once at least `threshold` of it stays on screen for `minMs` without a break. */
  function createPlacementTracker(client, key, opts) {
    opts = opts || {};
    var threshold = opts.threshold != null ? opts.threshold : 0.5;
    var minMs = opts.minMs != null ? opts.minMs : 1000;
    var session = -1, impressed = false, viewed = false, since = null;
    var t = {
      key: key,
      get viewed() { return viewed; },
      get inViewSince() { return since; },
      /* fraction: 0..1 of the placement on screen right now. nowMs defaults to Date.now(). */
      update: function (fraction, nowMs) {
        var now = nowMs != null ? nowMs : Date.now();
        var f = typeof fraction === "number" && fraction > 0 ? Math.min(fraction, 1) : 0;
        // A new session (or none yet, after the last one ended) counts the placement afresh.
        if (session !== client._sessionNumber() || (f > 0 && client.sessionId === null)) {
          session = client._sessionNumber(); impressed = false; viewed = false; since = null;
        }
        if (f > 0 && !impressed) {
          impressed = true;
          client.impression(key);
          session = client._sessionNumber(); // the impression may have started the session
        }
        if (f >= threshold) {
          if (since === null) since = now;
          if (!viewed && now - since >= minMs) {
            viewed = true;
            client.viewable(key, { dwell_ms: Math.round(now - since) });
          }
        } else {
          since = null;
        }
        return t;
      },
      interaction: function (props) { client.interaction(key, props); },
      click: function (props) { client.click(key, props); },
      reset: function () { impressed = false; viewed = false; since = null; },
    };
    return t;
  }

  function init(opts) {
    if (!opts || !opts.endpoint || !opts.apiKey) throw new Error("MelaScale.init needs { endpoint, apiKey }");
    var storage = opts.storage || (function () { try { return root.localStorage; } catch (e) { return null; } })();
    var cfg = {
      endpoint: String(opts.endpoint),
      apiKey: String(opts.apiKey),
      platform: opts.platform || "webgl",
      region: opts.region || guessRegion(),
      playerId: opts.playerId || (storage ? storedPlayerId(storage) : uuid()),
      flushMs: opts.flushIntervalMs || 5000,
      batch: Math.min(opts.batchSize || 50, MAX_BATCH),
      debug: !!opts.debug,
      fetch: opts.fetch || (typeof root.fetch === "function" ? root.fetch.bind(root) : null),
      autoTrackPage: opts.autoTrackPage !== false,
    };
    if (PLATFORMS.indexOf(cfg.platform) < 0) warn("platform should be one of " + PLATFORMS.join(", ") + ', got "' + cfg.platform + '"');
    if (cfg.region !== "unknown" && REGIONS.indexOf(cfg.region) < 0) warn("region should be one of " + REGIONS.join(", ") + ', got "' + cfg.region + '"');

    var queue = [];
    var sessionId = null;
    var sessionNumber = 0;
    var startedAt = 0;
    var timer = null;
    var sending = false;
    var inflight = Promise.resolve();
    var backoffMs = 0;
    var stopped = false;

    function log() { if (cfg.debug && root.console) root.console.log.apply(root.console, ["[mela]"].concat([].slice.call(arguments))); }
    function warn(msg) { if (root.console) root.console.warn("[mela] " + msg); }

    function schedule(ms) {
      if (timer || stopped) return;
      timer = setTimeout(function () { timer = null; flush(false); }, ms);
    }

    function enqueue(event, placement, props, extra) {
      if (stopped) return;
      if (!sessionId && event !== "session_start") startSession();
      var ev = {
        event_id: uuid(),
        event: event,
        session_id: sessionId,
        player_id: cfg.playerId,
        platform: cfg.platform,
        region: cfg.region,
        ts: new Date().toISOString(),
        props: props || {},
      };
      if (placement) ev.placement = String(placement);
      if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) ev[k] = extra[k];
      queue.push(ev);
      if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
      // While retrying after a failure, wait for the backoff timer instead of sending early.
      if (queue.length >= cfg.batch && !backoffMs && !sending) flush(false);
      else schedule(backoffMs || cfg.flushMs);
    }

    function startSession(props) {
      sessionId = uuid();
      sessionNumber += 1;
      startedAt = Date.now();
      enqueue("session_start", null, props);
    }

    function beacon(events) {
      var nav = root.navigator;
      if (!nav || typeof nav.sendBeacon !== "function" || typeof root.Blob !== "function") return false;
      // sendBeacon can't set headers, so the key goes in the query string.
      var sep = cfg.endpoint.indexOf("?") >= 0 ? "&" : "?";
      try {
        return nav.sendBeacon(cfg.endpoint + sep + "key=" + encodeURIComponent(cfg.apiKey), new root.Blob([JSON.stringify({ events: events })], { type: "text/plain" }));
      } catch (e) { return false; }
    }

    /* Send what's queued. useBeacon: the page is going away, so hand it to sendBeacon. */
    function flush(useBeacon) {
      if (timer) { clearTimeout(timer); timer = null; }
      if (!queue.length) return Promise.resolve();
      if (useBeacon) {
        while (queue.length) {
          var chunk = queue.slice(0, 200);
          if (!beacon(chunk)) break;
          queue.splice(0, chunk.length);
        }
        if (!queue.length) return Promise.resolve();
      }
      if (sending) return inflight.then(function () { return flush(false); });
      if (!cfg.fetch) { warn("no fetch available; events stay queued"); return Promise.resolve(); }
      var events = queue.splice(0, MAX_BATCH);
      var body = JSON.stringify({ events: events });
      sending = true;
      inflight = cfg.fetch(cfg.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": cfg.apiKey },
        body: body,
        keepalive: body.length < 60000,
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          sending = false;
          if (r.status >= 500 || r.status === 429) { retry(events, "HTTP " + r.status); return; }
          backoffMs = 0;
          if (r.status === 401) warn("API key rejected (" + (j.error || "401") + "). Events dropped. Check the key in Mela Scale → Settings → API keys.");
          else if (!r.ok) warn("batch refused (" + r.status + "): " + (j.error || "") + ". Events dropped.");
          else if (j.rejected && j.rejected.length) warn(j.rejected.length + " event(s) rejected, first: " + j.rejected[0].reason);
          log("sent", events.length, r.status, j);
          if (queue.length) schedule(0);
        });
      }, function (e) {
        sending = false;
        retry(events, e && e.message);
      });
      return inflight;
    }

    /* Network error, 5xx or 429: put the batch back and try again later (5 s, 10 s, … up to 60 s).
       The event_ids make a resend safe if the first attempt did reach the server. */
    function retry(events, why) {
      queue = events.concat(queue);
      if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
      backoffMs = Math.min(backoffMs ? backoffMs * 2 : cfg.flushMs, 60000);
      log("send failed (" + why + "), retrying in", backoffMs, "ms");
      schedule(backoffMs);
    }

    var client = {
      version: VERSION,
      get sessionId() { return sessionId; },
      get playerId() { return cfg.playerId; },
      get queued() { return queue.length; },
      _sessionNumber: function () { return sessionNumber; },

      /* Sessions. Optional: the first event starts one, and hiding/closing the page ends it. */
      sessionStart: function (props) {
        if (sessionId) client.sessionEnd(false);
        startSession(props);
      },
      sessionEnd: function (useBeacon) {
        if (!sessionId) return;
        enqueue("session_end", null, { duration_sec: Math.round((Date.now() - startedAt) / 1000) });
        sessionId = null;
        flush(useBeacon !== false);
      },

      /* Brand placements. `placement` is the key from the game's Placements tab. */
      impression: function (placement, props) { enqueue("impression", placement, props); },
      viewable: function (placement, props) { enqueue("viewable", placement, props); },
      interaction: function (placement, props) { enqueue("interaction", placement, props); },
      click: function (placement, props) { enqueue("click", placement, props); },
      /* conversion({ value: 4.99, currency: "USD" }, "optional-placement-key") */
      conversion: function (props, placement) { enqueue("conversion", placement, props); },

      /* Game progress. status: "start" | "complete" | "fail". */
      progression: function (status, level, props) {
        var p = {};
        if (props) for (var k in props) if (Object.prototype.hasOwnProperty.call(props, k)) p[k] = props[k];
        p.status = status;
        p.level = String(level);
        enqueue("progression", null, p);
      },
      levelStart: function (level, props) { client.progression("start", level, props); },
      levelComplete: function (level, props) { client.progression("complete", level, props); },
      levelFail: function (level, props) { client.progression("fail", level, props); },

      /* Anything else: name is 1-64 of a-z A-Z 0-9 _ . : - (e.g. "item_crafted"). */
      track: function (name, props, placement) { enqueue("custom", placement, props, { name: String(name) }); },

      /* Your own anonymous player id (never an email or real name). */
      identify: function (playerId) { if (playerId) cfg.playerId = String(playerId).slice(0, 128); },
      setRegion: function (region) { cfg.region = region; },
      setPlatform: function (platform) { cfg.platform = platform; },

      /* Viewability helpers. */
      placement: function (key, o) { return createPlacementTracker(client, key, o); },
      observeElement: function (el, key, o) {
        o = o || {};
        var tracker = createPlacementTracker(client, key, o);
        if (!el || typeof root.IntersectionObserver !== "function") {
          warn("observeElement needs an element and IntersectionObserver; send impression/viewable yourself");
          return function () {};
        }
        var ratio = 0, t = null, done = false;
        var threshold = o.threshold != null ? o.threshold : 0.5;
        var minMs = o.minMs != null ? o.minMs : 1000;
        function tick() {
          if (done) return;
          var hidden = root.document && root.document.visibilityState === "hidden";
          tracker.update(hidden ? 0 : ratio);
          if (t) { clearTimeout(t); t = null; }
          if (!hidden && ratio >= threshold && !tracker.viewed && tracker.inViewSince !== null) {
            t = setTimeout(tick, Math.max(16, minMs - (Date.now() - tracker.inViewSince)) + 10);
          }
        }
        var io = new root.IntersectionObserver(function (entries) {
          ratio = entries[entries.length - 1].intersectionRatio;
          tick();
        }, { threshold: [0, 0.01, 0.25, 0.5, 0.75, 1] });
        io.observe(el);
        var onVis = function () { tick(); };
        if (root.document) root.document.addEventListener("visibilitychange", onVis);
        return function stop() {
          done = true;
          if (t) clearTimeout(t);
          io.disconnect();
          if (root.document) root.document.removeEventListener("visibilitychange", onVis);
        };
      },

      /* GET the endpoint with this key: { ok, api_version, game: { id, title }, placements: [...] }. */
      verify: function () {
        if (!cfg.fetch) return Promise.reject(new Error("no fetch available"));
        return cfg.fetch(cfg.endpoint, { method: "GET", headers: { "x-api-key": cfg.apiKey } })
          .then(function (r) { return r.json().catch(function () { return { ok: false, error: "HTTP " + r.status }; }); });
      },

      flush: function () { return flush(false); },
      /* Stop sending (e.g. the player opted out). Queued events are discarded. */
      shutdown: function () {
        stopped = true;
        queue = [];
        if (timer) { clearTimeout(timer); timer = null; }
      },
    };

    if (cfg.autoTrackPage && typeof root.addEventListener === "function") {
      root.addEventListener("pagehide", function () { client.sessionEnd(true); });
      if (root.document && typeof root.document.addEventListener === "function") {
        root.document.addEventListener("visibilitychange", function () {
          if (root.document.visibilityState === "hidden") flush(true);
        });
      }
    }
    return client;
  }

  return { init: init, guessRegion: guessRegion, version: VERSION };
});
