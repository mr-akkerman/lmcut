import { create } from 'zustand';
import { endCrop } from './cropEditingStore';
import { usePathEditingStore } from './pathEditingStore';
import { setTool } from './toolStore';

// Session-only tool state: which effect's mask (ADR 0176) shows its handles on
// the preview canvas. A drag previews through the effect overrides and commits
// one history entry on release.
export const useMaskEditingStore = create<{ layerId: string | null; effectId: string | null }>(
  () => ({ layerId: null, effectId: null }),
);

/// One on-canvas edit at a time: the select tool, and no crop or path edit
/// alongside (their handles would take the same presses).
export function beginMaskEdit(layerId: string, effectId: string): void {
  setTool('select');
  endCrop();
  usePathEditingStore.getState().setLayer(null);
  useMaskEditingStore.setState({ layerId, effectId });
}
export function endMaskEdit(): void {
  useMaskEditingStore.setState({ layerId: null, effectId: null });
}

// Opening a motion-path edit closes the mask edit, as opening a crop does
// (`editCrop`): the path's handles mount where the mask's would hide them.
usePathEditingStore.subscribe((s) => { if (s.layerId !== null && useMaskEditingStore.getState().layerId !== null) endMaskEdit(); });
