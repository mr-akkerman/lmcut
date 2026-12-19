// Register raw font bytes into a FontFaceSet so canvas/OffscreenCanvas text
// rasterization can use them. Works on both the main thread (document.fonts)
// and inside a Worker (self.fonts) — FontFace + FontFaceSet.add are available
// in both. MUST be awaited before any PixiJS Text is rasterized, or the first
// frames fall back to a system font (the bundled-font lazy-load gotcha).
// Faces resolve to session-stable bytes in the font registry. Registration
// belongs to the document/Worker, not a Compositor: reopening Preview must not
// add another native copy of every font to document.fonts. Weak keys keep an
// independent font set from being retained by this registry.
import { CanvasTextMetrics } from "pixi.js";

/** One face to register: its family, its file's bytes and, for a library
 *  face, the CSS weight descriptor it covers ("100 900" for a variable font,
 *  "700" for a static bold). No weight: the browser's default (400). */
export interface FontSource { family: string; bytes: ArrayBuffer; weight?: string }

const registrations = new WeakMap<FontFaceSet, Map<string, Promise<void>>>();

/** Bumped whenever a face lands in any set: text measured before then may
 *  have fallen back to another font and must be laid out again. */
let generation = 0;
export function fontGeneration(): number { return generation; }

export async function loadFontsIntoFaceSet(
  faceSet: FontFaceSet,
  fonts: readonly FontSource[],
): Promise<void> {
  let registered = registrations.get(faceSet);
  if (!registered) {
    registered = new Map();
    registrations.set(faceSet, registered);
  }
  const faces = registered;
  await Promise.all(
    fonts.map(({ family, bytes, weight }) => {
      const key = `${family}\u0000${weight ?? ""}`;
      let pending = faces.get(key);
      if (!pending) {
        const attempt = (async () => {
          const face = weight ? new FontFace(family, bytes, { weight }) : new FontFace(family, bytes);
          await face.load();
          faceSet.add(face);
          // LANDMINE: Pixi caches a font's ascent/descent by CSS font string,
          // not by style, so text measured in a fallback before this face
          // landed would keep the fallback's line metrics for the session.
          CanvasTextMetrics.clearMetrics();
          generation += 1;
        })().catch((error: unknown) => {
          // Retry only the failed face; successful siblings stay installed.
          if (faces.get(key) === attempt) faces.delete(key);
          throw error;
        });
        faces.set(key, attempt);
        pending = attempt;
      }
      return pending;
    }),
  );
}
