import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { updateLayerParamTracks, type AnimTrack, type CompositionSummary, type EffectMaskView, type LayerSummary } from '../ipc';
import { logMutationFailure } from '../errors/tryMutate';
import { autoKeyTrack } from '../keyframe/autoKey';
import { resolveAnimated } from '../render/animated';
import { clearTransientOverrides, setTransientOverrides } from '../render/effects/effectOverrides';
import { effectMaskKey, MASK_DEFAULTS } from '../../shared/effects/mask';
import { endMaskEdit, useMaskEditingStore } from '../state/maskEditingStore';
import { usePrimaryLayerId } from '../state/selectionStore';
import { useOpenComposition } from '../state/projectStore';
import { usePreviewRenderTargetId } from '../state/compositionAnchorStore';
import { useFocusedPlayheadReader } from '../state/playheadProjection';
import { useActiveTool } from '../state/toolStore';
import { getGizmoProbe } from './gizmoProbeRegistry';
import { layerFrameAt } from './centerInFrame';
import { compToClient, containFit, layerQuad, type Pt } from './gizmoGeometry';
import { observeClientRect } from './layoutRectCache';
import { cropDelta, cropPoint } from './cropGeometry';
import { dragMask, maskHandlePoint, maskOutline, pointerAngleDeg, shortestTurnDeg, type FrameSize, type MaskBox, type MaskHandle } from './maskGeometry';
import { isInTransientWidget } from '../shortcuts/match';

const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'rotate'] as const;
const BOX_FIELDS = ['x', 'y', 'w', 'h', 'rotation'] as const;

/// Handles for the effect mask being edited (ADR 0176), while its layer is the
/// selection on the open composition and the select tool is active.
export function MaskOverlayHost() {
  const { layerId, effectId } = useMaskEditingStore();
  const selected = usePrimaryLayerId();
  const composition = useOpenComposition();
  const target = usePreviewRenderTargetId();
  const tool = useActiveTool();
  const track = composition?.tracks.find(t => t.layers.some(l => l.id === layerId));
  const layer = track?.layers.find(l => l.id === layerId);
  const effect = layer?.effects?.find(e => e.id === effectId);
  const valid = layerId !== null && layerId === selected && target === composition?.id && tool === 'select'
    && !!effect?.mask && !!layer?.enabled && !layer.locked && !!track?.enabled && !track.locked;
  useEffect(() => { if (layerId && !valid) endMaskEdit(); }, [layerId, valid]);
  return valid && layer && effect && composition
    ? <MaskOverlay key={`${layer.id}:${effect.id}`} layer={layer} effectId={effect.id} composition={composition} />
    : null;
}

const maskOf = (layer: LayerSummary, effectId: string): EffectMaskView | null =>
  layer.effects?.find(e => e.id === effectId)?.mask ?? null;

function boxAt(mask: EffectMaskView, tInLayerUs: number): MaskBox {
  const v = (f: typeof BOX_FIELDS[number]) => resolveAnimated(mask[f], tInLayerUs, MASK_DEFAULTS[f]);
  return { x: v('x'), y: v('y'), w: v('w'), h: v('h'), rotation: v('rotation') };
}

function MaskOverlay({ layer, effectId, composition }: { layer: LayerSummary; effectId: string; composition: CompositionSummary }) {
  const { t } = useTranslation();
  const svg = useRef<SVGSVGElement>(null);
  const live = useRef(layer); live.current = layer;
  const readTime = useFocusedPlayheadReader();
  const reader = useRef(readTime); reader.current = readTime;
  const geometry = useRef<{ q: Pt[]; size: FrameSize; box: MaskBox; tInLayerUs: number } | null>(null);
  const draft = useRef<MaskBox | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  const drag = useRef<{ pointer: number; start: Pt; box: MaskBox; handle: MaskHandle; q: Pt[]; size: FrameSize; tInLayerUs: number; angle: number; turn: number } | null>(null);
  const cancel = () => { drag.current = null; draft.current = null; clearTransientOverrides(effectId); };

  useEffect(() => {
    mounted.current = true;
    const el = svg.current!;
    const bounds = observeClientRect(el);
    let raf = 0;
    let drawn = '';
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const probe = getGizmoProbe(), canvas = probe?.canvasRect();
      const now = reader.current(), current = live.current;
      const mask = maskOf(current, effectId);
      const fit = canvas && containFit(canvas, composition.width, composition.height);
      // Untransformed frames at the composition origin: an Adjustment layer's
      // is the composition (ADR 0176), a Color layer's its own rectangle.
      const fixed = current.params.kind === 'Adjustment' ? { w: composition.width, h: composition.height }
        : current.params.kind === 'Color' ? { w: current.params.width, h: current.params.height } : null;
      const size = fixed ?? probe?.naturalSizeOf(current.id);
      if (!fit || !size || !mask || now < current.t_start_us || now >= current.t_end_us) {
        el.style.visibility = 'hidden'; geometry.current = null; drawn = ''; return;
      }
      const comp = fixed
        ? [{ x: 0, y: 0 }, { x: size.w, y: 0 }, { x: size.w, y: size.h }, { x: 0, y: size.h }]
        : layerQuad({ ...layerFrameAt(current, now, size), visibleRect: null });
      const q = comp.map(p => compToClient(p, fit));
      const tInLayerUs = now - current.t_start_us;
      const box = draft.current ?? boxAt(mask, tInLayerUs);
      geometry.current = { q, size, box: boxAt(mask, tInLayerUs), tInLayerUs };
      const own = bounds.rect();
      const signature = JSON.stringify([q, box, mask.shape, own.left, own.top]);
      if (signature === drawn) return;
      drawn = signature;
      const toLocal = (p: Pt) => { const c = cropPoint(q, p.x, p.y); return { x: c.x - own.left, y: c.y - own.top }; };
      el.style.visibility = 'visible';
      const outline = maskOutline(box, size, mask.shape).map(toLocal);
      el.querySelector('[data-mask-outline]')?.setAttribute('points', outline.map(p => `${p.x},${p.y}`).join(' '));
      const top = toLocal(maskHandlePoint(box, size, 'n')), knob = toLocal(maskHandlePoint(box, size, 'rotate'));
      const stem = el.querySelector<SVGLineElement>('[data-mask-stem]')!;
      stem.setAttribute('x1', String(top.x)); stem.setAttribute('y1', String(top.y));
      stem.setAttribute('x2', String(knob.x)); stem.setAttribute('y2', String(knob.y));
      for (const h of handles) {
        const p = toLocal(maskHandlePoint(box, size, h));
        el.querySelector(`[data-mask-handle="${h}"]`)?.setAttribute('transform', `translate(${p.x} ${p.y})`);
      }
    };
    draw();
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Enter') return;
      if (isInTransientWidget(e.target)) return;
      if (e.target instanceof HTMLElement && e.target.closest('input,textarea,[contenteditable="true"]')) return;
      e.preventDefault(); e.stopPropagation();
      if (drag.current) cancel(); else if (!busy.current) endMaskEdit();
    };
    window.addEventListener('keydown', key, true);
    return () => { mounted.current = false; cancelAnimationFrame(raf); bounds.dispose(); window.removeEventListener('keydown', key, true); cancel(); };
  }, [layer.id, effectId, composition.width, composition.height]);

  const framePoint = (q: Pt[], x: number, y: number) => cropDelta(q, x - q[0]!.x, y - q[0]!.y);
  const down = (e: React.PointerEvent<SVGElement>, handle: MaskHandle) => {
    const g = geometry.current;
    if (e.button !== 0 || !g || busy.current) return;
    e.preventDefault(); e.stopPropagation();
    const at = framePoint(g.q, e.clientX, e.clientY);
    drag.current = { pointer: e.pointerId, start: { x: e.clientX, y: e.clientY }, box: g.box, handle, q: g.q, size: g.size, tInLayerUs: g.tInLayerUs,
      angle: at ? pointerAngleDeg(g.box, g.size, at) : 0, turn: 0 };
    svg.current!.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const delta = cropDelta(d.q, e.clientX - d.start.x, e.clientY - d.start.y);
    if (!delta) return;
    if (d.handle === 'rotate') {
      // Summed step by step so the ±180° cut is crossed the short way.
      const to = framePoint(d.q, e.clientX, e.clientY);
      if (to) { const a = pointerAngleDeg(d.box, d.size, to); d.turn += shortestTurnDeg(d.angle, a); d.angle = a; }
    }
    const next = dragMask(d.box, d.size, d.handle, delta, d.turn, e.shiftKey ? 15 : undefined);
    draft.current = next;
    setTransientOverrides(effectId, Object.fromEntries(BOX_FIELDS.map(f => [`mask.${f}`, next[f]])));
  };
  const up = async (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    move(e);
    const next = draft.current;
    drag.current = null;
    svg.current?.releasePointerCapture(e.pointerId);
    const mask = maskOf(live.current, effectId);
    const changed = next && mask ? BOX_FIELDS.filter(f => Math.abs(next[f] - d.box[f]) > 1e-9) : [];
    if (!next || !mask || changed.length === 0) { cancel(); return; }
    busy.current = true;
    // One history entry for the fields the drag moved; a keyframed field gets
    // a key at the playhead, as any auto-keyed edit does.
    const entries = changed.map((f): [string, AnimTrack<number>] => [effectMaskKey(effectId, f), autoKeyTrack(mask[f], d.tInLayerUs, next[f])]);
    try { await updateLayerParamTracks(layer.id, entries); }
    catch (err) { logMutationFailure(err, 'Mask'); }
    finally { busy.current = false; if (mounted.current) cancel(); else clearTransientOverrides(effectId); }
  };
  return <svg ref={svg} data-testid="mask-overlay" aria-label={t('effects.mask.edit')}
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible', visibility: 'hidden', touchAction: 'none' }}
    onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={() => { if (drag.current) cancel(); }}>
    <polygon data-mask-outline fill="transparent" stroke="white" strokeWidth={1.5} strokeDasharray="6 3"
      style={{ pointerEvents: 'all', cursor: 'move' }} onPointerDown={e => down(e, 'move')} />
    <line data-mask-stem stroke="white" strokeOpacity={0.7} />
    {handles.map(h => <g key={h} data-mask-handle={h} style={{ pointerEvents: 'all', cursor: h === 'rotate' ? 'grab' : 'pointer' }} onPointerDown={e => down(e, h)}>
      <rect x={-10} y={-10} width={20} height={20} fill="transparent" />
      {h === 'rotate'
        ? <circle r={4.5} fill="white" stroke="#222" />
        : <rect x={-4} y={-4} width={8} height={8} fill="white" stroke="#222" />}
    </g>)}
  </svg>;
}
