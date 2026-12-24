import { expect, it } from "vitest";
import { Texture, TextureSource } from "pixi.js";
import { VideoClipSprite } from "./VideoClipSprite";

// A coded 320×180 frame; the texture's UV corners say which coded corner
// lands at each displayed corner (top-left, top-right, bottom-right,
// bottom-left).
function external(): Texture {
  return new Texture({ source: new TextureSource({ width: 320, height: 180 }) });
}
function corners(t: Texture): number[][] {
  const u = t.uvs;
  return [[u.x0, u.y0], [u.x1, u.y1], [u.x2, u.y2], [u.x3, u.y3]];
}

it("shows a frame as coded when the media has no rotation", () => {
  const sprite = new VideoClipSprite({ layerId: "l", mediaId: "m" });
  const tex = external();
  sprite.bindExternalTexture(tex);
  expect(sprite.sprite.texture).toBe(tex);
});

it("turns a clockwise quarter turn upright and reports the upright size", () => {
  const sprite = new VideoClipSprite({ layerId: "l", mediaId: "m" });
  sprite.setRotation(90);
  sprite.bindExternalTexture(external());
  const shown = sprite.sprite.texture;
  expect([shown.orig.width, shown.orig.height]).toEqual([180, 320]);
  // Turning clockwise brings the coded bottom-left corner to the top-left.
  expect(corners(shown)).toEqual([[0, 1], [0, 0], [1, 0], [1, 1]]);
});

it("turns a half turn and a counter-clockwise quarter turn", () => {
  const half = new VideoClipSprite({ layerId: "l", mediaId: "m" });
  half.setRotation(180);
  half.bindExternalTexture(external());
  expect([half.sprite.texture.orig.width, half.sprite.texture.orig.height]).toEqual([320, 180]);
  expect(corners(half.sprite.texture)[0]).toEqual([1, 1]);

  const ccw = new VideoClipSprite({ layerId: "l", mediaId: "m" });
  ccw.setRotation(270);
  ccw.bindExternalTexture(external());
  expect([ccw.sprite.texture.orig.width, ccw.sprite.texture.orig.height]).toEqual([180, 320]);
  expect(corners(ccw.sprite.texture)[0]).toEqual([1, 0]);
});

it("turns the frame already bound when the rotation arrives later", () => {
  const sprite = new VideoClipSprite({ layerId: "l", mediaId: "m" });
  const tex = external();
  sprite.bindExternalTexture(tex);
  sprite.setRotation(90);
  expect(sprite.sprite.texture.orig.width).toBe(180);
  sprite.setRotation(0);
  expect(sprite.sprite.texture).toBe(tex);
});

it("reuses one view per bound texture and leaves an ingest-owned texture alive", () => {
  const sprite = new VideoClipSprite({ layerId: "l", mediaId: "m" });
  sprite.setRotation(90);
  const tex = external();
  sprite.bindExternalTexture(tex);
  const first = sprite.sprite.texture;
  sprite.bindExternalTexture(tex);
  expect(sprite.sprite.texture).toBe(first);
  sprite.dispose();
  expect(tex.destroyed).toBe(false);
  expect(tex.source.destroyed).toBe(false);
});

it("drops its picture off the playhead without destroying an ingest-owned texture, and binds again", () => {
  const sprite = new VideoClipSprite({ layerId: "l", mediaId: "m" });
  sprite.setRotation(90);
  const tex = external();
  sprite.bindExternalTexture(tex);
  const view = sprite.sprite.texture;
  sprite.releasePicture();
  // Not staged until a frame binds again: an EMPTY sprite never stages.
  expect(sprite.stageReady).toBe(false);
  expect(view.destroyed).toBe(true);
  expect(tex.destroyed).toBe(false);
  sprite.bindExternalTexture(tex);
  expect(sprite.stageReady).toBe(true);
  expect(sprite.sprite.texture.orig.width).toBe(180);
});
