// An effect mask's box (ADR 0176) on the preview canvas. A mask lives in 0..1
// of the layer's frame, but its rotation and its handles work in the frame's
// own units (`size`), so a rotated box keeps its shape on a non-square layer.
import { MASK_RANGES, type MaskField } from '../../shared/effects/mask';
import type { Pt } from './gizmoGeometry';

export interface MaskBox { x: number; y: number; w: number; h: number; rotation: number }
export type MaskHandle = 'move' | 'rotate' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export interface FrameSize { w: number; h: number }

const SIGN: Record<Exclude<MaskHandle, 'move' | 'rotate'>, [number, number]> = {
  nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0],
};

const rad = (deg: number) => (deg * Math.PI) / 180;

/** A point of the box, given in box space as signs of its half extents
 *  (-1..1 on each axis), in 0..1 of the frame. */
export function maskBoxPoint(b: MaskBox, size: FrameSize, sx: number, sy: number): Pt {
  const c = Math.cos(rad(b.rotation)), s = Math.sin(rad(b.rotation));
  const hx = (sx * b.w * size.w) / 2, hy = (sy * b.h * size.h) / 2;
  const cx = (b.x + b.w / 2) * size.w, cy = (b.y + b.h / 2) * size.h;
  return { x: (cx + c * hx - s * hy) / size.w, y: (cy + s * hx + c * hy) / size.h };
}

/** The outline as frame points: four corners, or an ellipse of `segments`. */
export function maskOutline(b: MaskBox, size: FrameSize, shape: 'rect' | 'ellipse', segments = 64): Pt[] {
  if (shape === 'rect') return [maskBoxPoint(b, size, -1, -1), maskBoxPoint(b, size, 1, -1), maskBoxPoint(b, size, 1, 1), maskBoxPoint(b, size, -1, 1)];
  return Array.from({ length: segments }, (_, i) => {
    const a = (2 * Math.PI * i) / segments;
    return maskBoxPoint(b, size, Math.cos(a), Math.sin(a));
  });
}

/** Where each handle sits, in frame points. */
export function maskHandlePoint(b: MaskBox, size: FrameSize, h: Exclude<MaskHandle, 'move'>): Pt {
  if (h === 'rotate') {
    // Above the top edge, a fixed fraction of the frame's shorter side away,
    // in frame units so a box of no height still shows it apart.
    const c = Math.cos(rad(b.rotation)), s = Math.sin(rad(b.rotation));
    const hy = -(b.h * size.h) / 2 - 0.08 * Math.min(size.w, size.h);
    const cx = (b.x + b.w / 2) * size.w, cy = (b.y + b.h / 2) * size.h;
    return { x: (cx - s * hy) / size.w, y: (cy + c * hy) / size.h };
  }
  return maskBoxPoint(b, size, ...SIGN[h]);
}

function clamp(f: MaskField, v: number): number {
  const [lo, hi] = MASK_RANGES[f];
  return Math.min(hi, Math.max(lo, v));
}

/** The pointer's angle about the box centre, degrees, in frame units. */
export function pointerAngleDeg(b: MaskBox, size: FrameSize, p: Pt): number {
  const cx = (b.x + b.w / 2) * size.w, cy = (b.y + b.h / 2) * size.h;
  return (Math.atan2(p.y * size.h - cy, p.x * size.w - cx) * 180) / Math.PI;
}

/** The turn from angle `a` to `b`, the short way: −180..180. A drag sums
 *  these step by step, so crossing ±180° neither jumps nor stops a turn
 *  past half a revolution. */
export function shortestTurnDeg(a: number, b: number): number {
  return ((((b - a + 180) % 360) + 360) % 360) - 180;
}

/** The box after a drag of `handle` by `d` (frame units, 0..1) from `start`.
 *  A resize keeps the opposite edge where it was; `rotate` adds `turnDeg`, the
 *  pointer's accumulated turn about the centre. */
export function dragMask(start: MaskBox, size: FrameSize, handle: MaskHandle, d: Pt, turnDeg = 0, snapDeg?: number): MaskBox {
  if (handle === 'move') return { ...start, x: clamp('x', start.x + d.x), y: clamp('y', start.y + d.y) };
  const W = size.w, H = size.h;
  const cx = (start.x + start.w / 2) * W, cy = (start.y + start.h / 2) * H;
  if (handle === 'rotate') {
    let deg = start.rotation + turnDeg;
    if (snapDeg) deg = Math.round(deg / snapDeg) * snapDeg;
    return { ...start, rotation: clamp('rotation', Math.round(deg * 10) / 10) };
  }
  const [sx, sy] = SIGN[handle];
  const c = Math.cos(rad(start.rotation)), s = Math.sin(rad(start.rotation));
  const resize = (k: number): MaskBox => {
    const lx = d.x * k * W, ly = d.y * k * H;
    const bx = c * lx + s * ly, by = -s * lx + c * ly;
    const bw = start.w * W, bh = start.h * H;
    // Bounded before the centre moves, so a size held at its limit keeps the
    // opposite edge pinned instead of dragging the box along.
    const nw = Math.min(MASK_RANGES.w[1] * W, Math.max(0, bw + sx * bx)), nh = Math.min(MASK_RANGES.h[1] * H, Math.max(0, bh + sy * by));
    const ex = (sx * (nw - bw)) / 2, ey = (sy * (nh - bh)) / 2;
    const ncx = cx + c * ex - s * ey, ncy = cy + s * ex + c * ey;
    const w = clamp('w', nw / W), h = clamp('h', nh / H);
    return { ...start, w, h, x: ncx / W - w / 2, y: ncy / H - h / 2 };
  };
  const inRange = (b: MaskBox) => b.x === clamp('x', b.x) && b.y === clamp('y', b.y);
  const full = resize(1);
  if (inRange(full)) return full;
  // The dragged edge would carry the box's corner out of x/y's range: clamping
  // the corner would move the opposite edge instead. Take the longest part of
  // the drag that stays in range, so the opposite edge holds.
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (inRange(resize(mid))) lo = mid; else hi = mid;
  }
  const held = resize(lo);
  return { ...held, x: clamp('x', held.x), y: clamp('y', held.y) };
}
