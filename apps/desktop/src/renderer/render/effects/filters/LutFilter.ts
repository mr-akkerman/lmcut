import { defaultFilterVert, Filter, GlProgram, GpuProgram, Texture, UniformGroup } from "pixi.js";
import { LUT_GL, LUT_WGSL } from "./lutSources";
import type { LutTexture } from "./lutTextures";
import { pinUniformBuffer, releaseUniformBuffer } from "./uniformBufferResidency";

/// The `lut` effect (ADR 0175): one pass through a float lookup texture. With
/// no table bound (not loaded yet, or none named) it passes the layer through
/// unchanged; an export never reaches that state, it waits for its tables.
export class LutFilter extends Filter {
  private readonly lutUniforms: UniformGroup;
  private bound: LutTexture | null = null;
  private intensity = 100;

  constructor() {
    const lutUniforms = new UniformGroup({
      uLutSize: { value: 2, type: "f32" },
      uLutCols: { value: 1, type: "f32" },
      uLutDims: { value: 3, type: "f32" },
      uIntensity: { value: 0, type: "f32" },
      uAtlasSize: { value: new Float32Array([1, 1]), type: "vec2<f32>" },
      uDomainMin: { value: new Float32Array([0, 0, 0]), type: "vec3<f32>" },
      uDomainMax: { value: new Float32Array([1, 1, 1]), type: "vec3<f32>" },
    });
    super({
      gpuProgram: GpuProgram.from({
        vertex: { source: LUT_WGSL, entryPoint: "mainVertex" },
        fragment: { source: LUT_WGSL, entryPoint: "mainFragment" },
      }),
      glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: LUT_GL, name: "lut" }),
      resources: { lutUniforms, uLutTexture: Texture.EMPTY.source, uLutSampler: Texture.EMPTY.source.style },
    });
    this.lutUniforms = lutUniforms;
  }

  override apply(...args: Parameters<Filter["apply"]>): void {
    super.apply(...args);
    pinUniformBuffer(this.lutUniforms);
  }

  override destroy(destroyPrograms = false): void {
    releaseUniformBuffer(this.lutUniforms);
    super.destroy(destroyPrograms);
  }

  /// 0..100: how much of the graded colour replaces the source.
  setIntensity(v: number): void {
    this.intensity = Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 100;
    this.sync();
  }

  /// The table to draw with, or null to pass through.
  setTable(lut: LutTexture | null): void {
    if (lut === this.bound) return;
    this.bound = lut;
    const r = this.resources as Record<string, unknown>;
    const source = lut?.texture.source ?? Texture.EMPTY.source;
    r.uLutTexture = source;
    r.uLutSampler = source.style;
    if (lut) {
      const u = this.lutUniforms.uniforms as Record<string, unknown>;
      u.uLutSize = lut.size;
      u.uLutCols = lut.cols;
      u.uLutDims = lut.dims;
      (u.uAtlasSize as Float32Array).set(lut.atlas);
      (u.uDomainMin as Float32Array).set(lut.domainMin);
      (u.uDomainMax as Float32Array).set(lut.domainMax);
    }
    this.sync();
  }

  get table(): LutTexture | null { return this.bound; }

  private sync(): void {
    (this.lutUniforms.uniforms as Record<string, unknown>).uIntensity = this.bound ? this.intensity : 0;
    this.lutUniforms.update();
  }
}
