// @vitest-environment node
import { describe, expect, it } from "vitest";
import { VISUAL_EFFECT_PARAMS } from "../../../../../shared/effects/params";
import {
  COLOR_MATRIX_MEMBER, fusableMember, fusedFragGl, fusedUniformNames, fusedWgsl,
  SHADER_OPS, shaderOpFragGl, shaderOpIsIdentity, shaderOpUniformNames, shaderOpWgsl, toWgsl,
} from "./shaderOpSources";

const KINDS = Object.keys(SHADER_OPS);

describe("shader-op sources", () => {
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
    const reserved = ["filter", "mod", "set", "target", "smooth", "meta", "pass", "type", "precision", "half", "fixed", "input", "output", "sample", "active", "common", "partition"];
    for (const kind of KINDS) {
      const body = SHADER_OPS[kind]!.body;
      const declared = [...body.matchAll(/\b(?:float|vec[234])\s+(\w+)\s*=/g)].map((m) => m[1]);
      for (const name of declared) expect(reserved, `${kind} ${name}`).not.toContain(name);
      // A bare integer next to an operator would be an int in GLSL ES.
      expect(body.replace(/u_\w+|w_\w+|vec[234]|\d+\.\d+/g, ""), kind).not.toMatch(/[-+*/(,]\s*\d+\s*[-+*/),;]/);
    }
  });

  it("fuse only the per-pixel kinds, and the colour matrix", () => {
    expect(fusableMember(COLOR_MATRIX_MEMBER)).toBe(true);
    for (const kind of KINDS) expect(fusableMember(kind), kind).toBe(SHADER_OPS[kind]!.mode !== "premultiplied");
    expect(fusableMember("blur")).toBe(false);
  });

  it("give each member of a fused run its own uniforms, read only in its own block", () => {
    const members = [...KINDS.filter(fusableMember), COLOR_MATRIX_MEMBER, "exposure"];
    const names = fusedUniformNames(members);
    expect(new Set(names).size).toBe(names.length);
    const gl = fusedFragGl(members), wgsl = fusedWgsl(members);
    for (const u of names) {
      expect(gl, u).toContain(`uniform float ${u};`);
      expect(wgsl, u).toContain(`  ${u}: f32,`);
    }
    // Every uniform a body reads carries its member's index.
    expect(gl.replace(/uniform float u_\d+_\w+;/g, "")).not.toMatch(/\bu_(?!\d+_)\w+/);
    expect(wgsl.replace(/^ {2}u_\d+_\w+: f32,$/gm, "")).not.toMatch(/(^|[^.])\bu_\w+/m);
    // Each member is skipped at its identity.
    members.forEach((_, i) => expect(gl).toContain(`if (u_${i}_identity < 0.5) {`));
  });
});
