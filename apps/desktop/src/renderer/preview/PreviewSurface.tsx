import { CropOverlayHost } from './CropOverlay';
import { MaskOverlayHost } from './MaskOverlay';
import { PreviewContextMenu } from './PreviewContextMenu';
import { canEditCrop } from '../commands/cropCommands';
import { canScaleLayer } from '../commands/scaleCommands';
import { framePointerTarget } from '../commands/pointerCommands';
import { transportPlay, transportPause, transportSeek, usePlaybackStore } from "../state/playbackStore";
/// Project preview surface. Renders the project through the Pixi
/// compositor (the only preview path) inside a PixiErrorBoundary, or an
/// empty-state / loading placeholder when there is no content or no
/// composition yet. Forwards play/pause/seek/refresh/export to the
/// underlying PixiPreview.

import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { compositionOrRoot, useProjectStore } from "../state/projectStore";
import { holdPreviewOnRoot } from "../state/compositionAnchorStore";
import { PixiPreview } from "../render/PixiPreview";
import type {
  PixiExportResult,
  PixiPreviewHandle,
} from "../render/pixiPreviewFlag";
import { PixiErrorBoundary } from "../render/PixiErrorBoundary";
import { SafeAreaGuidesHost } from "./SafeAreaGuides";
import { AgentPresenceFrame } from "./AgentPresenceFrame";
import { BriefMarks } from "./BriefMarks";
import { TextToolOverlayHost } from "./TextToolOverlay";
import { TransformGizmoHost } from "./TransformGizmo";
import { PreviewHandTool } from "./PreviewHandTool";
import { PreviewSuspendedNotice, type PreviewSuspendedBy } from "./PreviewSuspendedNotice";
import { usePreviewViewGestures } from "./previewViewGestures";

interface Props {
  /// True when the project has at least one layer. When false we
  /// render the empty-state placeholder.
  hasContent: boolean;
  /// Live accessor for the session decodability verdict (App's
  /// decodeProbeMemo). When it returns true for a source, the preview
  /// resolver shows the original immediately instead of waiting on a proxy.
  previewDecodableOf?: (mediaId: string) => boolean;
  /** Zone visibility gates presentation work, never playback ownership. */
  visible?: boolean;
  /** Screening's player (ADR 0169): draws the root whatever the Editing
   *  preview's target, and carries the brief marks and the point anchor.
   *  Screening does not edit, so the editing overlays (the gizmo, crop, the
   *  Text and Hand tools, the frame's context menu) are not mounted. */
  screening?: boolean;
  /** Shown with no content in place of the preview's own hint. */
  empty?: ReactNode;
}

export interface PreviewSurfaceHandle {
  currentDecodeDevices(): import('../render/decoder/session').PreviewDecodeDevice[];
  play(): void;
  pause(): void;
  seekTo(tUs: number): void;
  paused(): boolean;
  /// Re-resolve every clip's preview source against the live decodability
  /// bridge and re-composite. Delegates to the underlying PixiPreview.
  refreshSources(): void;
  /// Yield the preview's decoders to the export pipeline until the returned
  /// restore runs; `by` is who the surface says is using them meanwhile.
  suspendForExport(by: PreviewSuspendedBy): () => void;
  /// Run the Pixi export pipeline. Resolves with the encoded MP4
  /// bytes; rejects on failure. App.tsx owns the save dialog + file
  /// write so the existing ExportPanel can drive the pipeline.
  runPixiExport(opts: {
    resourcePlan: import("../../shared/export-resources").ExportResourcePlan;
    finalizationToken: string;
    onProgress?: (encoded: number, total: number) => void;
    encoderConfig?: VideoEncoderConfig;
    outputFps?: { num: number; den: number };
    startUs?: number;
    endUs?: number;
    keyframeIntervalSec?: number;
    writeChunk: (data: ArrayBuffer) => Promise<void>;
    /// Cancels export, including pending Motif reads and captures.
    signal?: AbortSignal;
    /// Output bit depth (8 = existing pipeline; 10 = f16/WebGL2 + native-encode).
    bitDepth?: 8 | 10;
    /// Present ⇒ the worker packs frames to this format and streams them to
    /// the native ffmpeg sink instead of WebCodecs-encoding.
    nativeSinkPixFmt?: "yuv420p" | "yuv420p10le" | "yuv422p" | "yuv422p10le";
    /// Stills mode (`render_frames`): no encoder; each frame comes back as a JPEG.
    stills?: import("../render/worker/runExport").RunExportInit["stills"];
    onStill?: import("../render/worker/runExport").RunExportInit["onStill"];
    /// Per-media decode routing table (see render/exportDecodeRouting.ts).
    decodeRouting?: import("../render/exportDecodeRouting").ExportDecodeRouting;
    /// false ⇒ captions are not drawn (`ExportSettings.burnCaptions`).
    burnCaptions?: boolean;
    /// Stills only: effects drawn as if switched off (`render_frames { compare }`).
    disabledEffectIds?: ReadonlySet<string>;
    /// Stills only: the project the caller read, drawn instead of the store's.
    summary?: import("../ipc").ProjectSummary;
  }): Promise<PixiExportResult>;
}

export const PreviewSurface = forwardRef<PreviewSurfaceHandle, Props>(
  function PreviewSurface(
    { hasContent, previewDecodableOf, visible = true, screening = false, empty },
    forwardedRef,
  ) {
    const { t } = useTranslation();
    // The root hold is taken before the canvas mounts, so the compositor and
    // the audio session start on the root rather than retarget to it.
    const [rootHeld, setRootHeld] = useState(false);
    useLayoutEffect(() => {
      if (!screening) return;
      const release = holdPreviewOnRoot();
      setRootHeld(true);
      return () => { release(); setRootHeld(false); };
    }, [screening]);
    const canvasReady = !screening || rootHeld;
    // Any composition will do — this decides only whether there is a project to
    // draw at all. WHICH composition is drawn is the preview's render target,
    // resolved inside `PixiPreview` (compositionAnchorStore.ts).
    const composition = useProjectStore((s) => compositionOrRoot(s.summary, null));

    const pixiRef = useRef<PixiPreviewHandle | null>(null);
    const [suspendedBy, setSuspendedBy] = useState<PreviewSuspendedBy | null>(null);
    // The wheel/middle-button view gestures bind HERE rather than inside
    // PixiPreview: this element is the one that contains the canvas AND every
    // overlay stacked on it, and the overlays are siblings of the Pixi host.
    // A callback ref, so the listeners attach when the surface mounts — a
    // ref object's identity never changes and would not re-run the effect.
    const [surface, setSurface] = useState<HTMLDivElement | null>(null);
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
    usePreviewViewGestures(surface);

    useImperativeHandle(
      forwardedRef,
      (): PreviewSurfaceHandle => ({
        currentDecodeDevices() {
          return pixiRef.current?.currentDecodeDevices() ?? [];
        },
        play() {
          transportPlay();
        },
        pause() {
          transportPause();
        },
        seekTo(tUs: number) {
          transportSeek(tUs);
        },
        paused() {
          return !usePlaybackStore.getState().requestedPlaying;
        },
        refreshSources() {
          pixiRef.current?.refreshSources();
        },
        suspendForExport(by) {
          setSuspendedBy(by);
          const restore = pixiRef.current?.suspendForExport();
          return () => { restore?.(); setSuspendedBy(null); };
        },
        async runPixiExport(opts) {
          const handle = pixiRef.current;
          if (!handle) {
            throw new Error("Pixi preview is not initialized yet.");
          }
          return handle.runExport(opts);
        },
      }),
      [],
    );

    if (!hasContent) {
      return empty ?? <span className="placeholder">{t("preview.empty_hint")}</span>;
    }
    const editing = visible && !screening;
    if (!composition) {
      return (
        <div className="preview-loading" aria-live="polite">
          <span className="preview-spinner" aria-hidden="true" />
          <span className="placeholder">{t("preview.preparing")}</span>
        </div>
      );
    }

    return (
      <div
        ref={setSurface}
        className="preview-video"
        onContextMenu={e => {
          if (screening) return;
          if (!canEditCrop() && !canScaleLayer() && framePointerTarget() === null) return;
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY });
        }}
        style={{
          position: "relative",
          width: "100%",
          height: "100%",
          overflow: "hidden",
        }}
      >
        {canvasReady && (
          <PixiErrorBoundary>
            <PixiPreview
              exportSuspended={suspendedBy !== null}
              ref={pixiRef}
              previewDecodableOf={previewDecodableOf}
              visible={visible}
            />
          </PixiErrorBoundary>
        )}
        {suspendedBy && <PreviewSuspendedNotice by={suspendedBy} />}
        {/* After the canvas so they stack above it; screen-space by design —
            see TransformGizmo.tsx. Skipped while the zone is hidden — an
            overlay would otherwise track a canvas nobody can see.
            The Text tool's click surface first: it must sit UNDER the gizmo
            host so an open inline editor stays clickable (TextToolOverlay.tsx).
            Then safe areas and the agent's frame: chrome about the frame,
            so they paint under the selection's box and handles. */}
        {editing && <TextToolOverlayHost />}
        {visible && <SafeAreaGuidesHost />}
        {visible && <AgentPresenceFrame />}
        {editing && <TransformGizmoHost />}
        {editing && <CropOverlayHost />}
        {editing && <MaskOverlayHost />}
        {/* Above the selection's box, which takes presses over its whole
            footprint: a pin under a full-frame clip must still be pressable. */}
        {visible && screening && canvasReady && <BriefMarks />}
        {editing && <PreviewHandTool />}
        {editing && contextMenu && <PreviewContextMenu {...contextMenu} onClose={() => setContextMenu(null)} />}
      </div>
    );
  },
);
