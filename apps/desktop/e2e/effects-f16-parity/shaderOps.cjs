// Loads the shader-op sources, their CPU reference and the bloom sources from
// the product's own files (transpiled, not copied) for the gate's shader-op and
// bloom phases, and names one non-neutral setting per kind. Shared by the
// WebGL host and the WebGPU host.
const fs = require("fs");
const os = require("os");
const path = require("path");

const FILTERS = path.resolve(__dirname, "../../src/renderer/render/effects/filters");
const FILES = ["shaderOps/shaderOpSources.ts", "shaderOps/shaderOpReference.ts", "bloomSources.ts"];

/// Transpile the product files into a temp folder and name it in the
/// environment the Electron hosts inherit. Runs in run.mjs (plain Node):
/// esbuild's sync API needs worker threads, which an Electron renderer lacks.
function prepare() {
  const esbuild = require("esbuild");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "shader-ops-gate-"));
  for (const file of FILES) {
    const src = fs.readFileSync(path.join(FILTERS, file), "utf8");
    fs.writeFileSync(path.join(out, path.basename(file).replace(/\.ts$/, ".js")), esbuild.transformSync(src, { loader: "ts", format: "cjs" }).code);
  }
  process.env.SHADER_OPS_GATE_DIR = out;
  return { dir: out, kinds: Object.keys(lib().sources.SHADER_OPS), stepped: ["posterize", "dither"], cleanup: () => fs.rmSync(out, { recursive: true, force: true }) };
}

function load(file, deps) {
  const js = fs.readFileSync(path.join(process.env.SHADER_OPS_GATE_DIR, file), "utf8");
  const module = { exports: {} };
  new Function("exports", "require", "module", js)(module.exports, (name) => deps[name], module);
  return module.exports;
}

// Loaded on first use, so run.mjs can call prepare() without evaluating a
// folder named by an inherited environment variable.
let loaded = null;
function lib() {
  if (!loaded) {
    if (!process.env.SHADER_OPS_GATE_DIR) throw new Error("SHADER_OPS_GATE_DIR is unset: run the gate through run.mjs");
    const sources = load("shaderOpSources.js", {});
    const reference = load("shaderOpReference.js", { "./shaderOpSources": sources });
    loaded = { sources, reference, bloom: load("bloomSources.js", {}) };
  }
  return loaded;
}

/// One pushed setting per kind; params left out take their neutral value
/// (or, for kinds without one, the value named here).
function gateParams(kind) {
  const op = lib().sources.SHADER_OPS[kind];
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
    vignette: { amount: -60, midpoint: 30, roundness: 40, feather: 60 },
    film_grain: { amount: 50, size: 1.5, roughness: 60 },
    chromatic_aberration: { amount: 6 },
    pixelate: { size: 6 },
    posterize: { levels: 5 },
    dither: { levels: 4, amount: 100 },
    lens_blur: { radius: 5 },
    tilt_shift: { radius: 5, center: 0.5, width: 0.2, feather: 0.2, angle: 20 },
  }[kind];
  return { ...base, ...set };
}

/// The seed and tick a timed kind renders with, on the GPU and in the reference.
const GATE_TIME = { seed: 3, tick: 100 };

/// Uniform values for `kind` at `params`, in the shape a UniformGroup takes.
function uniformsFor(kind, params) {
  const out = {};
  const { sources } = lib();
  for (const name of sources.shaderOpUniformNames(kind)) {
    const value = name === "u_identity" ? (sources.shaderOpIsIdentity(kind, params) ? 1 : 0)
      : name === "u_seed" ? GATE_TIME.seed : name === "u_tick" ? GATE_TIME.tick : params[name.slice(2)];
    out[name] = { value, type: "f32" };
  }
  return out;
}

/// Neutral params for `kind` (black & white has none: its own defaults).
function neutralParams(kind) {
  const op = lib().sources.SHADER_OPS[kind];
  if (!op.neutral) return gateParams(kind);
  const out = { ...gateParams(kind), ...op.neutral };
  return out;
}

module.exports = {
  get bloom() { return lib().bloom; },
  prepare,
  get sources() { return lib().sources; },
  get reference() { return lib().reference; },
  get KINDS() { return Object.keys(lib().sources.SHADER_OPS); },
  GATE_TIME,
  gateParams,
  neutralParams,
  uniformsFor,
};
