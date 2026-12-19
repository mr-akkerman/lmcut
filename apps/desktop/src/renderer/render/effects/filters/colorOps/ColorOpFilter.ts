import { defaultFilterVert, Filter, GlProgram, GpuProgram, UniformGroup } from "pixi.js";
import { colorOpFragGl, colorOpIsIdentity, colorOpUniformNames, colorOpWgsl, COLOR_OPS } from "./colorOpSources";
import { pinUniformBuffer, releaseUniformBuffer } from "../uniformBufferResidency";

const UNIFORM_BOUND = 1e6;

/// One filter class for every colour-grading kind: the kind picks the shader
/// body, each param is a `u_<param>` uniform, and `u_identity` is kept in step
/// so params at their neutral values pass the source through unchanged.
export class ColorOpFilter extends Filter {
  private readonly colorOpUniforms: UniformGroup;
  private readonly values: Record<string, number> = {};
  private readonly defaults: Readonly<Record<string, number>>;

  constructor(readonly kind: string, defaults: Readonly<Record<string, number>>) {
    const op = COLOR_OPS[kind];
    if (!op) throw new Error(`unknown colour op ${kind}`);
    const uniforms: Record<string, { value: number; type: "f32" }> = {};
    for (const name of colorOpUniformNames(kind)) uniforms[name] = { value: 0, type: "f32" };
    const colorOpUniforms = new UniformGroup(uniforms);
    super({
      gpuProgram: GpuProgram.from({
        vertex: { source: colorOpWgsl(kind), entryPoint: "mainVertex" },
        fragment: { source: colorOpWgsl(kind), entryPoint: "mainFragment" },
      }),
      glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: colorOpFragGl(kind), name: `color-op-${kind}` }),
      resources: { colorOpUniforms },
    });
    this.colorOpUniforms = colorOpUniforms;
    this.defaults = defaults;
    for (const p of op.params) this.applyParam(p, defaults[p] ?? 0);
  }

  override apply(...args: Parameters<Filter["apply"]>): void {
    super.apply(...args);
    pinUniformBuffer(this.colorOpUniforms);
  }

  override destroy(destroyPrograms = false): void {
    releaseUniformBuffer(this.colorOpUniforms);
    super.destroy(destroyPrograms);
  }

  /// A non-finite value (a hand-edited project, a runaway extrapolation) is
  /// the param's default; a finite one is bounded to stay finite in f32.
  applyParam(param: string, raw: number): void {
    const value = Number.isFinite(raw) ? Math.min(UNIFORM_BOUND, Math.max(-UNIFORM_BOUND, raw)) : (this.defaults[param] ?? 0);
    const u = this.colorOpUniforms.uniforms as Record<string, number>;
    this.values[param] = value;
    u[`u_${param}`] = value;
    u.u_identity = colorOpIsIdentity(this.kind, this.values) ? 1 : 0;
  }
}
