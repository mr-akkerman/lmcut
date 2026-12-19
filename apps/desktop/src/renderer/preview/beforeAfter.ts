// The preview's before/after compare (filters plan 21.14): while `before` is
// on, the preview draws every layer without its effects, so a grade can be
// judged against the untouched frame. Session-only: never saved, and the
// export path never reads it (`Compositor.compositeFrame`).
import { create } from "zustand";

export const useBeforeAfterStore = create<{ before: boolean }>(() => ({ before: false }));

export function setPreviewBefore(before: boolean): void {
  useBeforeAfterStore.setState({ before });
}
