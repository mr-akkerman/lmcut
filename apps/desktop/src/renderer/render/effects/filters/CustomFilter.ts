import { Buffer, BufferResource, BufferUsage, defaultFilterVert, Filter, GlProgram, GpuProgram } from "pixi.js";
import type { FilterSystem, RenderSurface, Texture } from "pixi.js";
import { FILTER_PARAM_SLOTS, FILTER_UNIFORM_FLOATS } from "../../../../shared/filters/contract";

/// A project's own filter (ADR 0174), drawn from main's compiled output: the
/// re-emitted WGSL for WebGPU and the GLSL ES 3.00 shell for WebGL2
/// (`native/src/filters.rs`). Its params and frame context travel in one
/// fixed `filterParams` block this filter owns and uploads itself, so no name
/// from the project reaches Pixi's generated uniform code.
export class CustomFilter extends Filter {
  private readonly block: Buffer;
  private readonly data: Float32Array;

  constructor(compiled: { wgsl: string; glsl: string }) {
    const data = new Float32Array(FILTER_UNIFORM_FLOATS);
    const block = new Buffer({ data, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST, label: "custom-filter-params" });
    // A per-filter block, like the UBOs `uniformBufferResidency.ts` pins: Pixi's
    // idle GC must not unload it while a bind group still points at it.
    block.autoGarbageCollect = false;
    super({
      gpuProgram: GpuProgram.from({
        vertex: { source: compiled.wgsl, entryPoint: "mainVertex" },
        fragment: { source: compiled.wgsl, entryPoint: "mainFragment" },
      }),
      // The program name is fixed: a filter's own name never reaches GLSL.
      glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: compiled.glsl, name: "custom-filter" }),
      // LANDMINE: the size must be given. Without it Pixi's WebGL2 path binds
      // the block with `bindBufferRange(..., size || 256)`: 256 bytes of a
      // 416-byte block, and every draw fails with INVALID_OPERATION.
      resources: { filterParams: new BufferResource({ buffer: block, size: data.byteLength }) },
    });
    this.block = block;
    this.data = data;
  }

  /// This frame's packed block (`packFilterUniforms`).
  setUniforms(values: Float32Array): void {
    this.data.set(values.subarray(0, FILTER_UNIFORM_FLOATS));
    this.block.update();
  }

  /// `ctx.resolution` is the frame this pass draws, known only here.
  override apply(filterManager: FilterSystem, input: Texture, output: RenderSurface, clearMode: boolean): void {
    const at = FILTER_PARAM_SLOTS * 4 + 4;
    const w = input.frame.width, h = input.frame.height;
    if (this.data[at] !== w || this.data[at + 1] !== h) {
      this.data[at] = w;
      this.data[at + 1] = h;
      this.block.update();
    }
    filterManager.applyFilter(this, input, output, clearMode);
  }

  override destroy(destroyPrograms = false): void {
    if (!this.block.destroyed) this.block.destroy();
    super.destroy(destroyPrograms);
  }
}
