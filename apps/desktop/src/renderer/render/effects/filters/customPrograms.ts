import { GlProgram, GpuProgram, defaultFilterVert } from "pixi.js";
import type { Renderer } from "pixi.js";

/// The programs of shader filters, shared by every filter instance drawing
/// one source and freed when the last instance is destroyed.
///
/// LANDMINE: Pixi's `GpuProgram.from` / `GlProgram.from` keep every source in a
/// module-level cache for the life of the page, and each renderer keeps what it
/// built from a program (the GL program object, the WGSL module) under keys
/// made from the source. A filter author iterating a draft makes a new source
/// per edit, so through `from` every draft stayed resident. Programs here are
/// made with `new`, counted, and on release dropped from the caches of every
/// renderer that drew them. The renderer caches are Pixi internals (8.x);
/// each step checks the shape it expects and does nothing otherwise, so a Pixi
/// that moved them leaks as before instead of failing. Pipelines built from a
/// program are not dropped: Pixi keys them by numbers it does not expose.
export interface ProgramPair { gpu: GpuProgram; gl: GlProgram }

interface Entry extends ProgramPair { refs: number; renderers: Set<Renderer> }

const entries = new Map<string, Entry>();

const keyOf = (c: { wgsl: string; glsl: string }) => `${c.wgsl}\u0000${c.glsl}`;

/** The programs for a compiled source, made once and shared; `release` each
 *  acquisition once. */
export function acquireFilterPrograms(compiled: { wgsl: string; glsl: string }): ProgramPair & { release: () => void; drawnBy: (r: Renderer) => void } {
  const key = keyOf(compiled);
  let e = entries.get(key);
  if (!e) {
    e = {
      gpu: new GpuProgram({
        vertex: { source: compiled.wgsl, entryPoint: "mainVertex" },
        fragment: { source: compiled.wgsl, entryPoint: "mainFragment" },
      }),
      // The program name is fixed: a filter's own name never reaches GLSL.
      gl: new GlProgram({ vertex: defaultFilterVert, fragment: compiled.glsl, name: "custom-filter" }),
      refs: 0,
      renderers: new Set(),
    };
    entries.set(key, e);
  }
  const entry = e;
  entry.refs++;
  let released = false;
  return {
    gpu: entry.gpu,
    gl: entry.gl,
    drawnBy: (r) => { entry.renderers.add(r); },
    release: () => {
      if (released) return;
      released = true;
      if (--entry.refs > 0) return;
      entries.delete(key);
      for (const r of entry.renderers) evict(r, entry);
      entry.renderers.clear();
      entry.gpu.destroy();
      entry.gl.destroy();
    },
  };
}

/** How many sources are held (tests). */
export function heldFilterPrograms(): number {
  return entries.size;
}

type Dict = Record<string | number, unknown>;
const isDict = (v: unknown): v is Dict => typeof v === "object" && v !== null;

/** Drops what `r` built from the pair's programs. */
function evict(r: Renderer, { gpu, gl }: ProgramPair): void {
  const shader = (r as unknown as { shader?: unknown }).shader;
  if (!isDict(shader)) return;
  // WebGL2: the GL program object and the generated uniform sync.
  const glKey = (gl as unknown as { _key?: unknown })._key;
  const glCtx = (r as unknown as { gl?: WebGL2RenderingContext }).gl;
  if (typeof glKey === "number" && isDict(shader._programDataHash)) {
    const data = shader._programDataHash[glKey];
    if (isDict(data) && glCtx && typeof WebGLProgram !== "undefined" && data.program instanceof WebGLProgram) glCtx.deleteProgram(data.program);
    delete shader._programDataHash[glKey];
    if (isDict(shader._shaderSyncFunctions)) delete shader._shaderSyncFunctions[glKey];
    if (shader._activeProgram === gl) shader._activeProgram = null;
  }
  // WebGPU: the bind group layouts and the shader modules, by source.
  const layoutKey = (gpu as unknown as { _layoutKey?: unknown })._layoutKey;
  if (typeof layoutKey === "number" && isDict(shader._gpuProgramData)) delete shader._gpuProgramData[layoutKey];
  const pipeline = (r as unknown as { pipeline?: unknown }).pipeline;
  if (isDict(pipeline) && isDict(pipeline._moduleCache)) {
    if (gpu.vertex) delete pipeline._moduleCache[gpu.vertex.source];
    if (gpu.fragment) delete pipeline._moduleCache[gpu.fragment.source];
  }
}
