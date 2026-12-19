import { create } from 'zustand';

// Session-only tool state: which effect's mask (ADR 0176) shows its handles on
// the preview canvas. A drag previews through the effect overrides and commits
// one history entry on release.
export const useMaskEditingStore = create<{ layerId: string | null; effectId: string | null }>(
  () => ({ layerId: null, effectId: null }),
);

export function beginMaskEdit(layerId: string, effectId: string): void {
  useMaskEditingStore.setState({ layerId, effectId });
}
export function endMaskEdit(): void {
  useMaskEditingStore.setState({ layerId: null, effectId: null });
}
