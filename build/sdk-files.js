/* Serves the game SDKs from the site, so the developer docs can link straight to them:
     <site>/sdk/mela-sdk.js, <site>/sdk/unity/MelaScale.cs, … (every file under sdk/)
     <site>/sdk/mela-scale-unity.zip, mela-scale-unreal.zip, mela-scale-godot.zip, mela-scale-js.zip
   `vite build` writes them into dist/sdk/; `vite dev` serves them from memory. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/* A plain (stored, uncompressed) zip. entries: [{ name: "Folder/file.txt", data: Buffer }] */
export function zip(entries) {
  const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // fixed date keeps builds reproducible
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8);      // stored
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function walk(dir) {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/* path under /sdk/ → file contents */
export function sdkFiles(sdkDir) {
  const files = new Map();
  for (const abs of walk(sdkDir).sort()) files.set(relative(sdkDir, abs).split(sep).join("/"), readFileSync(abs));
  const pick = (test, rename) => [...files].filter(([p]) => test(p)).map(([p, data]) => ({ name: rename(p), data }));
  const bundles = {
    "mela-scale-unity.zip": pick(p => p.startsWith("unity/"), p => "MelaScale/" + p.slice("unity/".length)),
    "mela-scale-unreal.zip": pick(p => p.startsWith("unreal/"), p => p.slice("unreal/".length)),
    "mela-scale-godot.zip": pick(p => p.startsWith("godot/"), p => "addons/mela_scale/" + p.slice("godot/".length)),
    "mela-scale-js.zip": pick(p => /^(mela-sdk\.m?js|react\/|three\/)/.test(p), p => "mela-scale/" + p),
  };
  for (const [name, entries] of Object.entries(bundles)) files.set(name, zip(entries));
  return files;
}

const TYPES = { js: "text/javascript", mjs: "text/javascript", cs: "text/plain", gd: "text/plain", h: "text/plain", cpp: "text/plain", uplugin: "application/json", md: "text/markdown", zip: "application/zip" };

export function sdkFilesPlugin(sdkDir) {
  return {
    name: "mela-sdk-files",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /^\/sdk\/([^?#]+)/.exec(req.url || "");
        if (!m) return next();
        const data = sdkFiles(sdkDir).get(decodeURIComponent(m[1]));
        if (!data) return next();
        res.setHeader("content-type", (TYPES[m[1].split(".").pop()] || "application/octet-stream") + (m[1].endsWith(".zip") ? "" : "; charset=utf-8"));
        res.end(data);
      });
    },
    generateBundle() {
      for (const [path, source] of sdkFiles(sdkDir)) this.emitFile({ type: "asset", fileName: "sdk/" + path, source });
    },
  };
}
