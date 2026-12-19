// Loads the colour-op shader sources and CPU reference from the product's own
// files (transpiled, not copied) for the gate's colour-op phases, and names one
// non-neutral setting per kind. Shared by the WebGL host and the WebGPU host.
const fs = require("fs");
const os = require("os");
const path = require("path");

const DIR = path.resolve(__dirname, "../../src/renderer/render/effects/filters/colorOps");
const FILES = ["colorOpSources.ts", "colorOpReference.ts"];

/// Transpile the two product files into a temp folder and name it in the
/// environment the Electron hosts inherit. Runs in run.mjs (plain Node):
/// esbuild's sync API needs worker threads, which an Electron renderer lacks.
function prepare() {
  const esbuild = require("esbuild");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "color-ops-gate-"));
  for (const file of FILES) {
    const src = fs.readFileSync(path.join(DIR, file), "utf8");
    fs.writeFileSync(path.join(out, file.replace(/\.ts$/, ".js")), esbuild.transformSync(src, { loader: "ts", format: "cjs" }).code);
  }
  process.env.COLOR_OPS_GATE_DIR = out;
  return out;
}

function load(file, deps) {
  const js = fs.readFileSync(path.join(process.env.COLOR_OPS_GATE_DIR, file), "utf8");
  const module = { exports: {} };
  new Function("exports", "require", "module", js)(module.exports, (name) => deps[name], module);
  return module.exports;
}

let sources = null;
let reference = null;
if (process.env.COLOR_OPS_GATE_DIR) {
  sources = load("colorOpSources.js", {});
  reference = load("colorOpReference.js", { "./colorOpSources": sources });
}

/// One pushed setting per kind; params left out take their neutral value
/// (or, for kinds without one, the value named here).
function gateParams(kind) {
  const op = sources.COLOR_OPS[kind];
  const base = { ...(op.neutral || {}) };
  for (const p of op.params) if (!(p in base)) base[p] = 0;
  const set = {
    exposure: { stops: 0.7 },
    white_balance: { temperature: 45, tint: -25 },
    lift_gamma_gain: { lift_r: 0.04, lift_b: -0.03, gamma_g: 1.3, gain_r: 0.9, gain_b: 1.1, offset_b: 0.02 },
    curves: { master_shadows: 60, master_highlights: -40, red_lights: 50, blue_darks: -45 },
    hsl: { red_hue: 60, orange_sat: -50, green_lum: 70, blue_sat: 40, aqua_hue: -80 },
    vibrance: { amount: 60 },
    fade: { amount: 40 },
    split_toning: { shadows_hue: 200, shadows_strength: 70, highlights_hue: 35, highlights_strength: 60, balance: 20 },
    black_white: { red: 40, green: 45, blue: 15 },
  }[kind];
  return { ...base, ...set };
}

/// Uniform values for `kind` at `params`, in the shape a UniformGroup takes.
function uniformsFor(kind, params) {
  const out = {};
  for (const name of sources.colorOpUniformNames(kind)) {
    const value = name === "u_identity" ? (sources.colorOpIsIdentity(kind, params) ? 1 : 0) : params[name.slice(2)];
    out[name] = { value, type: "f32" };
  }
  return out;
}

module.exports = { prepare, sources, reference, gateParams, uniformsFor, KINDS: sources ? Object.keys(sources.COLOR_OPS) : [] };
