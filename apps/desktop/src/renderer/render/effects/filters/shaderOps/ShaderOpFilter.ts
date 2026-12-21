import { defaultFilterVert, Filter, GlProgram, GpuProgram, UniformGroup } from "pixi.js";
import { shaderOpFragGl, shaderOpIsIdentity, shaderOpUniformNames, shaderOpWgsl, SHADER_OPS } from "./shaderOpSources";
import { pinUniformBuffer, releaseUniformBuffer } from "../uniformBufferResidency";

const UNIFORM_BOUND = 1e6;

/// One filter class for every single-pass built-in kind (colour grades,
/// stylise and optics): the kind picks the shader
/// body, each param is a `u_<param>` uniform, and `u_identity` is kept in step
/// so params at their neutral values pass the source through unchanged.
export class ShaderOpFilter extends Filter {
  private readonly shaderOpUniforms: UniformGroup;
  private readonly values: Record<string, number> = {};
  private readonly defaults: Readonly<Record<string, number>>;

  constructor(readonly kind: string, defaults: Readonly<Record<string, number>>) {
    const op = SHADER_OPS[kind];
    if (!op) throw new Error(`unknown shader op ${kind}`);
    const uniforms: Record<string, { value: number; type: "f32" }> = {};
    for (const name of shaderOpUniformNames(kind)) uniforms[name] = { value: 0, type: "f32" };
    const shaderOpUniforms = new UniformGroup(uniforms);
    super({
      gpuProgram: GpuProgram.from({
        vertex: { source: shaderOpWgsl(kind), entryPoint: "mainVertex" },
        fragment: { source: shaderOpWgsl(kind), entryPoint: "mainFragment" },
      }),
      glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: shaderOpFragGl(kind), name: `shader-op-${kind}` }),
      resources: { shaderOpUniforms },
    });
    this.shaderOpUniforms = shaderOpUniforms;
    this.defaults = defaults;
    for (const p of op.params) this.applyParam(p, defaults[p] ?? 0);
  }

  override apply(...args: Parameters<Filter["apply"]>): void {
    super.apply(...args);
    pinUniformBuffer(this.shaderOpUniforms);
  }

  override destroy(destroyPrograms = false): void {
    releaseUniformBuffer(this.shaderOpUniforms);
    super.destroy(destroyPrograms);
  }

  /// Feed a timed op its per-instance seed and the layer time as a whole
  /// millisecond count f32 holds exactly. Rounded, not floored: two frame
  /// times one microsecond apart on either side of a millisecond (a range
  /// export's frame grid against the preview's) must draw the same grain.
  setFrame(seed: number, tInLayerUs: number): void {
    const u = this.shaderOpUniforms.uniforms as Record<string, number>;
    if (!("u_tick" in u)) return;
    u.u_seed = Number.isFinite(seed) ? Math.trunc(seed) : 0;
    u.u_tick = Number.isFinite(tInLayerUs) ? (((Math.round(tInLayerUs / 1000) % 65536) + 65536) % 65536) : 0;
  }

  /// The uniforms as the shader reads them, for a fused pass that draws this
  /// op among others (`FusedPointFilter`).
  get uniformValues(): Readonly<Record<string, number>> {
    return this.shaderOpUniforms.uniforms as Record<string, number>;
  }

  /// A non-finite value (a hand-edited project, a runaway extrapolation) is
  /// the param's default; a finite one is bounded to stay finite in f32.
  applyParam(param: string, raw: number): void {
    const value = Number.isFinite(raw) ? Math.min(UNIFORM_BOUND, Math.max(-UNIFORM_BOUND, raw)) : (this.defaults[param] ?? 0);
    const u = this.shaderOpUniforms.uniforms as Record<string, number>;
    this.values[param] = value;
    u[`u_${param}`] = value;
    u.u_identity = shaderOpIsIdentity(this.kind, this.values) ? 1 : 0;
  }
}
