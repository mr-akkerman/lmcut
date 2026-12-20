// apps/desktop/src/renderer/app/stillsSheet.ts
//
// `render_frames { sheet: true }`: the rendered stills laid out as one labelled
// contact sheet, so an agent reads a beat's span in one image. Each frame keeps
// its own pixels; the label sits above it, never over the picture. A frame
// drawn with effects skipped (`without: ["effects"]`) says so in its label, and
// a `compare` pair says which side it is. `rect` crops each still to a region
// and scales it back up to the asked width before the sheet is laid out.

export interface Still { t_us: number; width: number; height: number; jpeg: ArrayBuffer; omitted?: readonly string[]; variant?: "before" | "after" }

export interface NormRect { x: number; y: number; w: number; h: number }

const LABEL_PX = 26;

export function sheetLayout(count: number, frameW: number, frameH: number, maxCols = 4) {
  const cols = Math.max(1, Math.min(maxCols, count));
  const rows = Math.max(1, Math.ceil(count / cols));
  return { cols, rows, width: cols * frameW, height: rows * (frameH + LABEL_PX), cell: (i: number) => ({ x: (i % cols) * frameW, y: Math.floor(i / cols) * (frameH + LABEL_PX) }) };
}

export const stillLabel = (tUs: number, omitted?: readonly string[], variant?: "before" | "after") =>
  `${(tUs / 1e6).toFixed(2)} s${variant ? ` · ${variant}` : ""}${omitted?.includes("effects") ? " · effects off" : ""}`;

/// The still cropped to `rect` (normalised, top left origin) and scaled to
/// fit `size` px on its longer side, keeping the region's aspect: a sliver
/// region must not ask for a canvas tens of thousands of pixels tall.
export async function cropStill(still: Still, rect: NormRect, size: number): Promise<Still> {
  const sx = Math.min(still.width - 1, Math.max(0, Math.floor(rect.x * still.width)));
  const sy = Math.min(still.height - 1, Math.max(0, Math.floor(rect.y * still.height)));
  const sw = Math.max(1, Math.min(still.width - sx, Math.round(rect.w * still.width)));
  const sh = Math.max(1, Math.min(still.height - sy, Math.round(rect.h * still.height)));
  const scale = size / Math.max(sw, sh);
  const width = Math.max(1, Math.round(sw * scale)), height = Math.max(1, Math.round(sh * scale));
  const bitmap = await createImageBitmap(new Blob([still.jpeg], { type: "image/jpeg" }), sx, sy, sw, sh, { resizeWidth: width, resizeHeight: height, resizeQuality: "high" });
  try {
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d", { alpha: false })!.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
    return { ...still, width, height, jpeg: await blob.arrayBuffer() };
  } finally {
    bitmap.close();
  }
}

export async function composeStillsSheet(frames: readonly Still[], maxCols = 4): Promise<{ width: number; height: number; jpeg: ArrayBuffer }> {
  const w = frames[0]!.width, h = frames[0]!.height;
  const layout = sheetLayout(frames.length, w, h, maxCols);
  const canvas = new OffscreenCanvas(layout.width, layout.height);
  const ctx = canvas.getContext("2d", { alpha: false })!;
  ctx.fillStyle = "#1e1e1e";
  ctx.fillRect(0, 0, layout.width, layout.height);
  ctx.font = "16px sans-serif";
  for (const [i, f] of frames.entries()) {
    const { x, y } = layout.cell(i);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(stillLabel(f.t_us, f.omitted, f.variant), x + 8, y + 18);
    const bitmap = await createImageBitmap(new Blob([f.jpeg], { type: "image/jpeg" }));
    try {
      ctx.drawImage(bitmap, x, y + LABEL_PX, w, h);
    } finally {
      bitmap.close();
    }
  }
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  return { width: layout.width, height: layout.height, jpeg: await blob.arrayBuffer() };
}
