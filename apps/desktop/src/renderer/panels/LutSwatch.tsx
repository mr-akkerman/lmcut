import { useEffect, useRef } from "react";
import { lutSwatch } from "../../shared/look/cube";

const W = 96;
const H = 54;

/// A LUT pool card's preview: a colour swatch graded through the table on the
/// CPU (main parses the pooled file, by media id). Nothing is drawn while the
/// file is missing or unreadable; the card keeps its placeholder.
export function LutSwatch({ mediaId, version }: { mediaId: string; version: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    void window.api.lut.readPooled(mediaId).then((lut) => {
      const el = canvas.current;
      if (!live || !lut || !el) return;
      const ctx = el.getContext("2d");
      ctx?.putImageData(new ImageData(lutSwatch(lut, W, H), W, H), 0, 0);
    }).catch(() => {});
    return () => { live = false; };
  }, [mediaId, version]);
  return <canvas ref={canvas} width={W} height={H} className="media-lut-swatch" aria-hidden="true" />;
}
