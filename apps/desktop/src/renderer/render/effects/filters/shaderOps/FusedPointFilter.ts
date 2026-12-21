import { ColorMatrixFilter, defaultFilterVert, Filter, GlProgram, GpuProgram, UniformGroup } from "pixi.js";
import { ShaderOpFilter } from "./ShaderOpFilter";
import {
  COLOR_MATRIX_MEMBER,
  fusableMember,
  fusedFragGl,
  fusedMemberUniformNames,
  fusedUniformNames,
  fusedWgsl,
  shaderOpUniformNames,
} from "./shaderOpSources";
import { pinUniformBuffer, releaseUniformBuffer } from "../uniformBufferResidency";

/// Uniform floats one fused pass may declare. WebGL2 guarantees 224 fragment
/// uniform vectors and a float may take a whole one; the rest is headroom for
/// the globals and the driver.
export const FUSED_UNIFORM_LIMIT = 160;

/// What a fused run calls `filter`, or null when it cannot join one: a
/// straight shader op, or a colour matrix whose alpha row is the identity and
/// that is either applied whole or off.
export function fusedMemberOf(filter: Filter): string | null {
  if (filter instanceof ShaderOpFilter) return fusableMember(filter.kind) ? filter.kind : null;
  if (filter instanceof ColorMatrixFilter) {
    // A partial `alpha` blends the matrix with the source; the fused body
    // applies it whole or skips it.
    if (filter.alpha !== 1 && filter.alpha !== 0) return null;
    const m = filter.matrix;
    return m[15] === 0 && m[16] === 0 && m[17] === 0 && m[18] === 1 && m[19] === 0 ? COLOR_MATRIX_MEMBER : null;
  }
  return null;
}

/// Uniform floats a member adds to a fused pass.
export function fusedMemberCost(member: string): number {
  return fusedMemberUniformNames(member, 0).length;
}

/// One pass drawing a run of per-pixel effects that would each take a full
/// pass of their own (docs/render.md § Effect chain). The members stay the
/// effect chain's own filters: their params are applied to them as before, and
/// this pass copies their uniforms on every draw, so a member's identity,
/// colour-pick overrides and timed noise read exactly as they would alone.
export class FusedPointFilter extends Filter {
  private readonly fusedUniforms: UniformGroup;
  readonly members: readonly string[];

  constructor(private readonly sources: readonly Filter[]) {
    const members = sources.map((f) => {
      const m = fusedMemberOf(f);
      if (m === null) throw new Error("a fused pass takes only per-pixel members");
      return m;
    });
    const uniforms: Record<string, { value: number; type: "f32" }> = {};
    for (const name of fusedUniformNames(members)) uniforms[name] = { value: 0, type: "f32" };
    const fusedUniforms = new UniformGroup(uniforms);
    const name = `fused-${members.join("-")}`;
    super({
      gpuProgram: GpuProgram.from({
        vertex: { source: fusedWgsl(members), entryPoint: "mainVertex" },
        fragment: { source: fusedWgsl(members), entryPoint: "mainFragment" },
      }),
      glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: fusedFragGl(members), name }),
      // The binding name the shared WGSL shell reads.
      resources: { shaderOpUniforms: fusedUniforms },
    });
    this.fusedUniforms = fusedUniforms;
    this.members = members;
  }

  /// Copy each member's current uniforms into this pass's.
  syncMembers(): void {
    const u = this.fusedUniforms.uniforms as Record<string, number>;
    this.sources.forEach((filter, i) => {
      const member = this.members[i]!;
      if (member === COLOR_MATRIX_MEMBER) {
        const cm = filter as ColorMatrixFilter;
        const m = cm.matrix;
        u[`u_${i}_identity`] = cm.alpha === 0 ? 1 : 0;
        for (let k = 0; k < 15; k++) u[`u_${i}_m${k}`] = m[k]!;
        return;
      }
      const own = (filter as ShaderOpFilter).uniformValues;
      for (const name of shaderOpUniformNames(member)) u[`u_${i}_${name.slice(2)}`] = own[name] ?? 0;
    });
  }

  override apply(...args: Parameters<Filter["apply"]>): void {
    this.syncMembers();
    super.apply(...args);
    pinUniformBuffer(this.fusedUniforms);
  }

  override destroy(destroyPrograms = false): void {
    releaseUniformBuffer(this.fusedUniforms);
    super.destroy(destroyPrograms);
  }
}
