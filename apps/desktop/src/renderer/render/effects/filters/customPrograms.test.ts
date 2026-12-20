// @vitest-environment jsdom
// Shader filter programs are shared per source and freed, with what each
// renderer built from them, once the last filter drawing the source goes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireFilterPrograms, heldFilterPrograms } from "./customPrograms";

const wgsl = (n: number) => `@vertex fn mainVertex() -> @builtin(position) vec4f { return vec4f(${n}.0); }\n@fragment fn mainFragment() -> @location(0) vec4f { return vec4f(1.0); }`;
const glsl = (n: number) => `#version 300 es\nprecision highp float;\nout vec4 o;\nvoid main() { o = vec4(${n}.0); }`;

const releases: Array<() => void> = [];
afterEach(() => { for (const r of releases.splice(0)) r(); });

afterEach(() => { vi.unstubAllGlobals(); });

describe("acquireFilterPrograms", () => {
  it("shares one pair per source and frees it with its last holder", () => {
    const a = acquireFilterPrograms({ wgsl: wgsl(1), glsl: glsl(1) });
    const b = acquireFilterPrograms({ wgsl: wgsl(1), glsl: glsl(1) });
    releases.push(a.release, b.release);
    expect(b.gpu).toBe(a.gpu);
    expect(b.gl).toBe(a.gl);
    const before = heldFilterPrograms();
    a.release();
    a.release(); // a second release of one acquisition counts once
    expect(heldFilterPrograms()).toBe(before);
    b.release();
    expect(heldFilterPrograms()).toBe(before - 1);
    // A new acquisition of the same source makes a fresh pair.
    const c = acquireFilterPrograms({ wgsl: wgsl(1), glsl: glsl(1) });
    releases.push(c.release);
    expect(c.gl).not.toBe(a.gl);
  });

  it("drops what each renderer built from a freed pair, and nothing else", () => {
    const p = acquireFilterPrograms({ wgsl: wgsl(2), glsl: glsl(2) });
    const glKey = (p.gl as unknown as { _key: number })._key;
    const layoutKey = (p.gpu as unknown as { _layoutKey: number })._layoutKey;
    const deleteProgram = vi.fn();
    // jsdom has no WebGL: a stand-in class makes the program object one.
    class FakeProgram {}
    vi.stubGlobal("WebGLProgram", FakeProgram);
    const program = new FakeProgram();
    const glRenderer = {
      gl: { deleteProgram },
      shader: { _programDataHash: { [glKey]: { program }, 7: { program: {} } }, _shaderSyncFunctions: { [glKey]: () => {}, 7: () => {} }, _activeProgram: p.gl },
    };
    // Pipelines are keyed with the program's layout key at 2^29 (Pixi's
    // getGraphicsStateKey); one of another program stays.
    const ours = 7 * 2 ** 45 + layoutKey * 2 ** 29 + 5;
    const theirs = 7 * 2 ** 45 + (layoutKey + 1) * 2 ** 29 + 5;
    const pipes = new Map<number, unknown>([[ours, {}], [theirs, {}]]);
    const gpuRenderer = {
      shader: { _gpuProgramData: { [layoutKey]: {}, 9: {} } },
      pipeline: { _moduleCache: { [p.gpu.vertex!.source]: {}, other: {} }, _pipeStateCaches: { 3: pipes } },
    };
    p.drawnBy(glRenderer as never);
    p.drawnBy(gpuRenderer as never);
    p.release();
    expect(Object.keys(glRenderer.shader._programDataHash)).toEqual(["7"]);
    expect(Object.keys(glRenderer.shader._shaderSyncFunctions)).toEqual(["7"]);
    expect(glRenderer.shader._activeProgram).toBeNull();
    expect(deleteProgram).toHaveBeenCalledWith(program);
    expect(Object.keys(gpuRenderer.shader._gpuProgramData)).toEqual(["9"]);
    expect(Object.keys(gpuRenderer.pipeline._moduleCache)).toEqual(["other"]);
    expect([...pipes.keys()]).toEqual([theirs]);
  });

  it("leaves a renderer whose caches have another shape alone", () => {
    const p = acquireFilterPrograms({ wgsl: wgsl(3), glsl: glsl(3) });
    p.drawnBy({ shader: null } as never);
    expect(() => p.release()).not.toThrow();
  });
});
