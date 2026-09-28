/**
 * Headless VST3 data-bundle export of the VOID — OWL module.
 * Uses the app's own exporter (buildVst3Manifest / buildVst3Ui) so param ids,
 * bindings and the UI renderer are byte-identical to the in-app Export modal —
 * but exports ONLY the module elements (no parts bin, no parked pack image)
 * and inlines every /textures/... reference as a data: URL so the bundle is
 * fully offline.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildVst3Manifest, buildVst3Ui } from "../src/lib/vst3Export";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PLUGIN_NAME = "VOID-SAMPLER OWL";

// The module: 28 build elements + 8 plates/nameplate. Everything else
// (parts bin group + children, pack source image) stays out of the plugin.
const INCLUDE = new Set([
  "uf9gd9u", "lwhhb25", "no517jc", "6ingmcw", "63ppotr", "2tio8hi", "c1ospvn",
  "uhf5946", "8fwez23", "shq1qy0", "dblmcwz", "fu1w1dd", "c16bbqa", "5ctpekl",
  "z6pgt4k", "4l5xhfh", "z8h2aqd", "hzp0u0u", "od04jnq", "21iw30p", "adek0cs",
  "0cveygd", "2t1jriu", "eb7j5rs", "iy38lev", "i9a7w97", "3dpx3k8",
  "o12bxoh", "98e7oze", "gykr82j", "8v1okea", "2sxcv38", "2p477bh", "xqu25a9", "tgc33u3",
]);

const session = JSON.parse(
  fs.readFileSync(path.join(root, "data", "sessions", "latest.json"), "utf8"),
);

// Locate the element list and canvas state wherever the session keeps them.
function findArrayOfElements(o: any): any[] | null {
  if (Array.isArray(o) && o.length && o.some((e) => e && e.id && INCLUDE.has(e.id))) return o;
  if (o && typeof o === "object") {
    for (const v of Object.values(o)) {
      const hit = findArrayOfElements(v);
      if (hit) return hit;
    }
  }
  return null;
}
function findCanvas(o: any): any | null {
  if (o && typeof o === "object" && !Array.isArray(o)) {
    if (typeof o.width === "number" && typeof o.height === "number" && "backgroundImage" in o) return o;
    for (const v of Object.values(o)) {
      const hit = findCanvas(v);
      if (hit) return hit;
    }
  }
  if (Array.isArray(o)) for (const v of o) { const hit = findCanvas(v); if (hit) return hit; }
  return null;
}

const allElements = findArrayOfElements(session);
const canvasState = findCanvas(session);
if (!allElements || !canvasState) throw new Error("session parse failed: elements or canvas not found");

const elements = allElements.filter((e: any) => INCLUDE.has(e.id)).map((e: any) => ({ ...e }));
if (elements.length !== INCLUDE.size) {
  const found = new Set(elements.map((e: any) => e.id));
  console.warn("MISSING from session:", [...INCLUDE].filter((i) => !found.has(i)));
}

// Inline /textures/<file> references (element faceSrc + CustomCode source).
const texDir = path.join(root, "data", "textures");
const dataUrlCache = new Map<string, string>();
function inline(name: string): string {
  let u = dataUrlCache.get(name);
  if (!u) {
    const f = path.join(texDir, name);
    if (!fs.existsSync(f)) { console.warn("texture missing:", name); return `/textures/${name}`; }
    u = `data:image/png;base64,${fs.readFileSync(f).toString("base64")}`;
    dataUrlCache.set(name, u);
  }
  return u;
}
const TEX_RE = /\/textures\/([A-Za-z0-9._-]+\.png)/g;
for (const el of elements) {
  if (typeof el.faceSrc === "string") {
    const m = el.faceSrc.match(/^\/textures\/([A-Za-z0-9._-]+\.png)$/);
    if (m) el.faceSrc = inline(m[1]);
  }
  if (typeof el.customCode === "string") {
    el.customCode = el.customCode.replace(TEX_RE, (_: string, n: string) => inline(n));
  }
}

const manifest = buildVst3Manifest(elements as any, canvasState as any, PLUGIN_NAME);
const ui = buildVst3Ui(elements as any, canvasState as any, [] as any, [] as any);

const out = path.join(root, "exports", "void-sampler-owl");
fs.mkdirSync(path.join(out, "ui"), { recursive: true });
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(out, "ui", "index.html"), ui["ui/index.html"]);
fs.writeFileSync(path.join(out, "ui", "params.js"), ui["ui/params.js"]);

console.log(`bundle -> ${out}`);
console.log(`plugin: ${manifest.plugin.name} ${manifest.plugin.width}x${manifest.plugin.height}`);
console.log(`params: ${manifest.params.length}, bindings: ${manifest.bindings.length}`);
console.log(`textures inlined: ${dataUrlCache.size}`);
