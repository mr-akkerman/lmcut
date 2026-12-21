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

/// A fused run (FusedPointFilter): grades, colour matrices (contrast -30,
/// saturation +20, rows as colorMatrices.ts writes them; a brightening past 1
/// and a darkening back, which a float target keeps apart only if the matrix
/// clamps nothing, as its own pass does not), the frame-relative vignette and
/// the timed grain, in one pass.
const CONTRAST = [0.7, 0, 0, 0, 0.15, 0, 0.7, 0, 0, 0.15, 0, 0, 0.7, 0, 0.15];
const SATURATION = (() => {
  const s = 1.2, k = 1 - s, l = [0.2126, 0.7152, 0.0722];
  return [l[0] * k + s, l[1] * k, l[2] * k, 0, 0, l[0] * k, l[1] * k + s, l[2] * k, 0, 0, l[0] * k, l[1] * k, l[2] * k + s, 0, 0];
})();
const BRIGHTEN = [1.6, 0, 0, 0, 0.1, 0, 1.6, 0, 0, 0.1, 0, 0, 1.6, 0, 0.1];
const DARKEN = [0.6, 0, 0, 0, 0, 0, 0.6, 0, 0, 0, 0, 0, 0.6, 0, 0];
const FUSED_RUN = [
  { kind: "exposure" }, { kind: "white_balance" }, { kind: "curves" }, { kind: "vibrance" },
  { matrix: CONTRAST }, { matrix: SATURATION }, { matrix: BRIGHTEN }, { matrix: DARKEN },
  { kind: "vignette" }, { kind: "film_grain" },
];

function fusedMembers() {
  return FUSED_RUN.map((m) => (m.matrix ? lib().sources.COLOR_MATRIX_MEMBER : m.kind));
}

/// Uniform values for the fused run, in the shape a UniformGroup takes;
/// `identity` puts every member at its identity.
function fusedUniforms(identity = false) {
  const out = {};
  FUSED_RUN.forEach((m, i) => {
    if (m.matrix) {
      out[`u_${i}_identity`] = { value: identity ? 1 : 0, type: "f32" };
      m.matrix.forEach((v, k) => { out[`u_${i}_m${k}`] = { value: v, type: "f32" }; });
      return;
    }
    for (const [name, u] of Object.entries(uniformsFor(m.kind, gateParams(m.kind)))) out[`u_${i}_${name.slice(2)}`] = u;
    if (identity) out[`u_${i}_identity`] = { value: 1, type: "f32" };
  });
  return out;
}

/// The run applied one member at a time on the CPU, through float
/// premultiplied intermediates as the separate passes would draw it: the
/// matrix (pixi's ColorMatrixFilter) clamps neither what it reads nor what it
/// writes.
function fusedReference(image) {
  let cur = image;
  for (const m of FUSED_RUN) {
    const data = new Array(cur.data.length);
    for (let y = 0; y < cur.height; y++) for (let x = 0; x < cur.width; x++) {
      const i = (y * cur.width + x) * 4;
      let px;
      if (m.matrix) {
        const a = cur.data[i + 3];
        if (a < 0.0001) px = cur.data.slice(i, i + 4);
        else {
          const c = [0, 1, 2].map((k) => cur.data[i + k] / a);
          const o = [0, 1, 2].map((r) =>
            m.matrix[r * 5] * c[0] + m.matrix[r * 5 + 1] * c[1] + m.matrix[r * 5 + 2] * c[2] + m.matrix[r * 5 + 3] * a + m.matrix[r * 5 + 4]);
          px = [o[0] * a, o[1] * a, o[2] * a, a];
        }
      } else px = lib().reference.shaderOpReferenceAt(m.kind, gateParams(m.kind), cur, x, y, GATE_TIME);
      for (let c = 0; c < 4; c++) data[i + c] = px[c];
    }
    cur = { width: cur.width, height: cur.height, data };
  }
  return cur;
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
  fusedMembers,
  fusedUniforms,
  fusedReference,
};
