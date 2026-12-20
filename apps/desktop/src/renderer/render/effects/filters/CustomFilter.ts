import { Buffer, BufferResource, BufferUsage, Filter } from "pixi.js";
import type { FilterSystem, RenderSurface, Texture } from "pixi.js";
import { FILTER_PARAM_SLOTS, FILTER_UNIFORM_FLOATS } from "../../../../shared/filters/contract";
import { acquireFilterPrograms } from "./customPrograms";

/// A project's own filter (ADR 0174), drawn from main's compiled output: the
/// re-emitted WGSL for WebGPU and the GLSL ES 3.00 shell for WebGL2
/// (`native/src/filters.rs`). Its params and frame context travel in one
/// fixed `filterParams` block this filter owns and uploads itself, so no name
/// from the project reaches Pixi's generated uniform code.
export class CustomFilter extends Filter {
  private readonly block: Buffer;
  private readonly data: Float32Array;
  private readonly programs: ReturnType<typeof acquireFilterPrograms>;

  constructor(compiled: { wgsl: string; glsl: string }) {
    const data = new Float32Array(FILTER_UNIFORM_FLOATS);
    const block = new Buffer({ data, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST, label: "custom-filter-params" });
    // A per-filter block, like the UBOs `uniformBufferResidency.ts` pins: Pixi's
    // idle GC must not unload it while a bind group still points at it.
    block.autoGarbageCollect = false;
    // Shared per source and freed with the last filter drawing it.
    const programs = acquireFilterPrograms(compiled);
    super({
      gpuProgram: programs.gpu,
      glProgram: programs.gl,
      // LANDMINE: the size must be given. Without it Pixi's WebGL2 path binds
      // the block with `bindBufferRange(..., size || 256)`: 256 bytes of a
      // 416-byte block, and every draw fails with INVALID_OPERATION.
      resources: { filterParams: new BufferResource({ buffer: block, size: data.byteLength }) },
    });
    this.block = block;
    this.data = data;
    this.programs = programs;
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
    this.programs.drawnBy(filterManager.renderer);
    filterManager.applyFilter(this, input, output, clearMode);
  }

  override destroy(): void {
    if (!this.block.destroyed) this.block.destroy();
    // The programs are the shared store's: never destroyed with one filter,
    // only released, and freed with the last filter drawing their source.
    super.destroy(false);
    this.programs.release();
  }
}
