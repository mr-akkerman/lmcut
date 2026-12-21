import { ColorMatrixFilter, Filter, UniformGroup } from "pixi.js";
import type { FilterSystem, RenderSurface, Texture } from "pixi.js";
import { acquireFilterPrograms } from "../customPrograms";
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

/// Members one fused pass may hold. Each distinct run is a program of its own,
/// compiled when first drawn; a bound keeps one compile short and the number
/// of distinct programs a project can ask for small.
export const FUSED_MEMBER_LIMIT = 8;

/// The largest matrix coefficient a fused pass takes, as `ShaderOpFilter`
/// bounds its params: f32 stays finite, so no product turns into NaN.
const MATRIX_BOUND = 1e6;

const IDENTITY_ROWS = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0];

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
/// pass of their own (docs/render.md § Boundaries, per-layer effects). The
/// members stay the effect chain's own filters: their params are applied to
/// them as before, and this pass copies their uniforms on every draw, so a
/// member's identity, colour-pick overrides and timed noise read exactly as
/// they would alone.
export class FusedPointFilter extends Filter {
  private readonly fusedUniforms: UniformGroup;
  private readonly programs: ReturnType<typeof acquireFilterPrograms>;
  readonly members: readonly string[];

  constructor(private readonly sources: readonly Filter[]) {
    const members = sources.map((f) => {
      const m = fusedMemberOf(f);
      if (m === null) throw new Error("a fused pass takes only per-pixel members");
      return m;
    });
    const uniforms: Record<string, { value: number; type: "f32" }> = {};
    for (const name of fusedUniformNames(members)) uniforms[name] = { value: 0, type: "f32" };
    if (members.length < 2 || members.length > FUSED_MEMBER_LIMIT) {
      throw new Error(`a fused pass takes 2 to ${FUSED_MEMBER_LIMIT} members`);
    }
    const fusedUniforms = new UniformGroup(uniforms);
    // Shared per run and freed with the last pass drawing it: through Pixi's
    // `from` every run a project ever drew would stay compiled for the page's
    // life (see the landmine in customPrograms.ts).
    const programs = acquireFilterPrograms({ wgsl: fusedWgsl(members), glsl: fusedFragGl(members) });
    super({
      gpuProgram: programs.gpu,
      glProgram: programs.gl,
      // The binding name the shared WGSL shell reads.
      resources: { shaderOpUniforms: fusedUniforms },
    });
    this.fusedUniforms = fusedUniforms;
    this.programs = programs;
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
        // Off, the identity, or a matrix gone non-finite (a runaway param)
        // passes its input on, as the single filter would at its neutral.
        const skip = cm.alpha === 0 || IDENTITY_ROWS.every((v, k) => m[k] === v) || !IDENTITY_ROWS.every((_, k) => Number.isFinite(m[k]));
        u[`u_${i}_identity`] = skip ? 1 : 0;
        for (let k = 0; k < 15; k++) u[`u_${i}_m${k}`] = skip ? IDENTITY_ROWS[k]! : Math.min(MATRIX_BOUND, Math.max(-MATRIX_BOUND, m[k]!));
        return;
      }
      const own = (filter as ShaderOpFilter).uniformValues;
      for (const name of shaderOpUniformNames(member)) u[`u_${i}_${name.slice(2)}`] = own[name] ?? 0;
    });
  }

  override apply(filterManager: FilterSystem, input: Texture, output: RenderSurface, clearMode: boolean): void {
    this.syncMembers();
    this.programs.drawnBy(filterManager.renderer);
    super.apply(filterManager, input, output, clearMode);
    pinUniformBuffer(this.fusedUniforms);
  }

  override destroy(): void {
    releaseUniformBuffer(this.fusedUniforms);
    // The programs are the shared store's: released, never destroyed here.
    super.destroy(false);
    this.programs.release();
  }
}
