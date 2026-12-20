// The mask box's canvas geometry: corners follow the rotation in the frame's
// own units, a resize pins the opposite edge, and a rotation drag turns about
// the centre.
import { describe, expect, it } from 'vitest';
import { dragMask, maskBoxPoint, maskHandlePoint, maskOutline, pointerAngleDeg, shortestTurnDeg } from './maskGeometry';

const box = { x: 0.25, y: 0.25, w: 0.5, h: 0.5, rotation: 0 };
const wide = { w: 200, h: 100 };

describe('mask box geometry', () => {
  it('places the unrotated corners on the box', () => {
    expect(maskOutline(box, wide, 'rect')).toEqual([{ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.25 }, { x: 0.75, y: 0.75 }, { x: 0.25, y: 0.75 }]);
  });

  it('rotates in frame units, so a quarter turn of a wide box keeps its pixel length', () => {
    const p = maskBoxPoint({ ...box, rotation: 90 }, wide, 1, 0);
    // The right edge's middle (50 px right of centre) lands 50 px below it.
    expect(p.x).toBeCloseTo(0.5);
    expect(p.y * wide.h - 0.5 * wide.h).toBeCloseTo(50);
  });

  it('keeps the opposite edge when a corner is dragged', () => {
    const r = dragMask(box, wide, 'se', { x: 0.1, y: 0.1 });
    expect(r.x).toBeCloseTo(0.25);
    expect(r.y).toBeCloseTo(0.25);
    expect(r.w).toBeCloseTo(0.6);
    expect(r.h).toBeCloseTo(0.6);
    const l = dragMask(box, wide, 'w', { x: -0.1, y: 0.3 });
    expect(l.x + l.w).toBeCloseTo(0.75);
    expect(l.h).toBeCloseTo(0.5);
  });

  it('stops a resize at the edge of x/y\'s range rather than moving the opposite edge', () => {
    // The left edge dragged far past x = -1: the right edge stays at 0.75.
    const l = dragMask(box, wide, 'w', { x: -5, y: 0 });
    expect(l.x).toBeCloseTo(-1, 4);
    expect(l.x + l.w).toBeCloseTo(0.75, 4);
    const t = dragMask(box, wide, 'nw', { x: -5, y: -5 });
    expect(t.x + t.w).toBeCloseTo(0.75, 4);
    expect(t.y + t.h).toBeCloseTo(0.75, 4);
  });

  it('lets a corner held at one bound follow the pointer along the other', () => {
    const t = dragMask(box, wide, 'nw', { x: -5, y: 0.2 });
    expect(t.x).toBeCloseTo(-1, 4);
    expect(t.y).toBeCloseTo(0.45, 4);
    expect(t.h).toBeCloseTo(0.3, 4);
  });

  it('resizes a box already on a bound, whatever the rounding of its centre', () => {
    const onEdge = { x: 2, y: 0.25, w: 0.5 + 16 * 2 ** -51, h: 0.5, rotation: 0 };
    const r = dragMask(onEdge, { w: 1920, h: 1080 }, 's', { x: 0, y: 0.2 });
    expect(r.h).toBeCloseTo(0.7, 4);
    expect(r.x).toBeLessThanOrEqual(2);
  });

  it('pins the opposite edge of a rotated box too', () => {
    const rotated = { ...box, rotation: 30 };
    const before = maskBoxPoint(rotated, wide, -1, 0);
    const r = dragMask(rotated, wide, 'e', { x: 0.05, y: 0.05 });
    const after = maskBoxPoint(r, wide, -1, 0);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('turns about the centre and snaps when asked', () => {
    const turn = shortestTurnDeg(pointerAngleDeg(box, wide, { x: 0.5, y: 0 }), pointerAngleDeg(box, wide, { x: 1, y: 0.5 }));
    expect(dragMask(box, wide, 'rotate', { x: 0, y: 0 }, turn).rotation).toBeCloseTo(90);
    expect(dragMask(box, wide, 'rotate', { x: 0, y: 0 }, 37, 15).rotation).toBe(30);
  });

  it('crosses the ±180° cut the short way', () => {
    // From just above the left horizontal to just below it is a small turn.
    expect(shortestTurnDeg(179, -179)).toBeCloseTo(2);
    expect(shortestTurnDeg(-179, 179)).toBeCloseTo(-2);
  });

  it('keeps the opposite edge pinned when a size runs into its limit', () => {
    const r = dragMask(box, wide, 'e', { x: 5, y: 0 });
    expect(r.w).toBe(2);
    expect(r.x).toBeCloseTo(0.25);
  });

  it('keeps the rotation handle apart from a box of no height', () => {
    const flat = { ...box, h: 0 };
    expect(maskHandlePoint(flat, wide, 'rotate').y).toBeLessThan(maskHandlePoint(flat, wide, 'n').y);
  });

  it('never shrinks past zero', () => {
    expect(dragMask(box, wide, 'se', { x: -2, y: -2 }).w).toBe(0);
  });
});
