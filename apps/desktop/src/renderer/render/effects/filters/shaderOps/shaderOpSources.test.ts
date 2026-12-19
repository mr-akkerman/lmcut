// @vitest-environment node
import { describe, expect, it } from "vitest";
import { VISUAL_EFFECT_PARAMS } from "../../../../../shared/effects/params";
import { SHADER_OPS, shaderOpFragGl, shaderOpIsIdentity, shaderOpUniformNames, shaderOpWgsl, toWgsl } from "./shaderOpSources";

const KINDS = Object.keys(SHADER_OPS);

describe("colour-op sources", () => {
  it("cover exactly the catalog params of each kind, in uniform order", () => {
    for (const kind of KINDS) {
      expect(Object.keys(VISUAL_EFFECT_PARAMS[kind] ?? {}), kind).toEqual([...SHADER_OPS[kind]!.params]);
    }
  });

  it("are neutral at catalog defaults except black & white", () => {
    for (const kind of KINDS) {
      const defaults = Object.fromEntries(Object.entries(VISUAL_EFFECT_PARAMS[kind]!).map(([k, s]) => [k, s.default]));
      expect(shaderOpIsIdentity(kind, defaults), kind).toBe(kind !== "black_white");
    }
  });

  it("declare every uniform in both languages", () => {
    for (const kind of KINDS) {
      const gl = shaderOpFragGl(kind), wgsl = shaderOpWgsl(kind);
      for (const u of shaderOpUniformNames(kind)) {
        expect(gl, `${kind} ${u}`).toContain(`uniform float ${u};`);
        expect(wgsl, `${kind} ${u}`).toContain(`  ${u}: f32,`);
      }
    }
  });

  it("use every param in the body", () => {
    for (const kind of KINDS) {
      for (const p of SHADER_OPS[kind]!.params) expect(SHADER_OPS[kind]!.body, `${kind} ${p}`).toMatch(new RegExp(`\\bu_${p}\\b`));
    }
  });

  it("leave no GLSL-only form in the derived WGSL body", () => {
    for (const kind of KINDS) {
      const w = toWgsl(SHADER_OPS[kind]!.body);
      expect(w, kind).not.toMatch(/\bfloat\s+\w+\s*=|\bvec[234]\s+\w+\s*=|\bvec[234]\(|\?|\bfor\s*\(/);
      expect(w, kind).not.toMatch(/(^|[^.])\bu_\w+/);
    }
  });

  it("keep to the subset: float literals carry a point and no reserved WGSL word is declared", () => {
    // WGSL reserved words, and GLSL ES 3.00 keywords reserved for future use.
    const reserved = ["filter", "mod", "set", "target", "smooth", "meta", "pass", "type", "precision", "half", "fixed", "input", "output", "sample", "active", "filter", "common", "partition"];
    for (const kind of KINDS) {
      const body = SHADER_OPS[kind]!.body;
      const declared = [...body.matchAll(/\b(?:float|vec[234])\s+(\w+)\s*=/g)].map((m) => m[1]);
      for (const name of declared) expect(reserved, `${kind} ${name}`).not.toContain(name);
      // A bare integer next to an operator would be an int in GLSL ES.
      expect(body.replace(/u_\w+|w_\w+|vec[234]|\d+\.\d+/g, ""), kind).not.toMatch(/[-+*/(,]\s*\d+\s*[-+*/),;]/);
    }
  });
});
