import { useLayoutEffect, type RefObject } from "react";
import { subscribeUiScale } from "../settings/layoutTheme";

/** What the content header gives up, in order, when its items do not fit on
 *  one line. Each step keeps the ones before it; the CSS (misc.css) reads
 *  them as `[data-squeeze~="<step>"]`. */
export const HEADER_SQUEEZE_STEPS = ["pill", "labels", "tight"] as const;

/** The steps a header at `level` has taken: the first `level` of them. */
export function squeezeTokens(level: number): string {
  return HEADER_SQUEEZE_STEPS.slice(0, level).join(" ");
}

/** Fits the content header to its width by measurement rather than by a width
 *  guess: from roomy, take one step at a time until nothing overflows. A
 *  guessed breakpoint cannot know the OS font metrics, the active locale, the
 *  agent pill's copy or whether the OS draws the caption buttons, so it fires
 *  too late on some machines and too early on others. The steps are written
 *  straight to the element so a measurement pass costs no React render. */
export function useHeaderSqueeze(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const header = ref.current;
    if (!header) return;
    const fit = () => {
      let level = 0;
      header.dataset.squeeze = "";
      while (level < HEADER_SQUEEZE_STEPS.length && header.scrollWidth > header.clientWidth) {
        level += 1;
        header.dataset.squeeze = squeezeTokens(level);
      }
    };
    fit();
    // No layout engine (jsdom): nothing to measure, nothing to follow.
    if (typeof ResizeObserver === "undefined") return;
    // The header's width moves with the window. What its items need moves with
    // their text (the language, the project name, the agent pill) and with the
    // fonts arriving. Observing the items' boxes instead would watch the steps'
    // own effect and re-enter the observer in the frame it delivered.
    const resize = new ResizeObserver(fit);
    resize.observe(header);
    const text = new MutationObserver(fit);
    text.observe(header, { childList: true, characterData: true, subtree: true });
    // A layout theme rescales every item while the bar keeps the window's
    // width (and usually its floor height), so neither observer sees it; nor
    // do faces that finish loading after a language switch.
    const unscale = subscribeUiScale(fit);
    document.fonts?.addEventListener("loadingdone", fit);
    return () => {
      resize.disconnect();
      text.disconnect();
      unscale();
      document.fonts?.removeEventListener("loadingdone", fit);
    };
  }, [ref]);
}
