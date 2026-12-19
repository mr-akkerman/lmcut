// The bodies of the rarer panels, wired to what App lends them: one component
// per kind, hosted by Editing's left drawer (`shell/EditingDrawer.tsx`,
// ADR 0169).
//
// A host supplies the contracts and whether the body is on screen; the focus
// region and any scroll wrapper are the host's.
import { type RefObject } from "react";

import { tryMutate } from "../errors/tryMutate";
import { HistoryPanel } from "../history/HistoryPanel";
import {
  importCancel,
  restackLayer,
  updateLayer,
  type ImportEntry,
  type KeybindingsMap,
  type ProjectSummary,
} from "../ipc";
import { type PreviewSurfaceHandle } from "../preview/PreviewSurface";
import { ShotsPanel } from "../shots/ShotsPanel";
import { jumpToTimeUs } from "../state/navigation";
import { useOpenComposition } from "../state/projectStore";
import { CaptionPanel } from "./CaptionPanel";
import { type OptimizeInfo } from "./importOptimize";
import { MarkerPanel } from "./MarkerPanel";
import { MediaDropZone, MediaPool } from "./MediaPool";
import { type MediaReadiness } from "./mediaReadiness";
import { PlayheadPanel } from "./PlayheadPanel";
import { RoleMixerPanel } from "./RoleMixerPanel";
import { TransitionsPanel } from "./TransitionsPanel";
import { FiltersPanel } from "./FiltersPanel";

/** What App lends every panel host: the project, the preview, the session's
 *  media state and the editor operations only App can perform. */
export interface PanelContracts {
  summary: ProjectSummary | null;
  previewRef: RefObject<PreviewSurfaceHandle | null>;
  onSeek: (timeUs: number) => void;
  onTogglePlay: () => void;
  previewDecodableOf: (mediaId: string) => boolean;
  revealedTrackId: string | null;
  keybindings: KeybindingsMap;
  importsById: ReadonlyMap<string, ImportEntry>;
  readinessById: ReadonlyMap<string, MediaReadiness>;
  readinessOf: (id: string) => MediaReadiness;
  optimizeById: ReadonlyMap<string, OptimizeInfo>;
  onMutated: () => Promise<void>;
  onImportMedia: () => Promise<void>;
  selectedLayerId: string | null;
  onSelectLayer: (layerId: string | null) => void;
  onRevealTrack: (trackId: string, layerId: string) => void;
}

export interface PanelBodyProps {
  contracts: PanelContracts;
  /** False while the host keeps the body mounted off screen. */
  visible: boolean;
}

export function MediaPanelBody({ contracts }: PanelBodyProps) {
  // Every body below shows the FOCUSED composition — the one whose timeline
  // last held the keyboard (`compositionAnchorStore.ts`): its tracks, links,
  // transitions and duration. The summary itself still supplies what is
  // project-wide — media, history.
  const comp = useOpenComposition();
  return (
    <MediaDropZone>
      <MediaPool
        media={contracts.summary?.media ?? []}
        readinessById={contracts.readinessById}
        optimizeById={contracts.optimizeById}
        fpsNum={comp?.fps_num ?? 30}
        fpsDen={comp?.fps_den ?? 1}
        importsById={contracts.importsById}
        onCancelImport={async (id) => {
          await importCancel(id).catch(() => false);
        }}
        onMutated={contracts.onMutated}
        onImportMedia={contracts.onImportMedia}
      />
    </MediaDropZone>
  );
}

export function CaptionPanelBody({ contracts }: PanelBodyProps) {
  return (
    <CaptionPanel
      onMutated={contracts.onMutated}
      selectedLayerId={contracts.selectedLayerId}
      onActivateCue={(layerId, trackId, startUs) => {
        // Cue activation = select the Text Layer, seek to its start, and
        // reveal it in Timeline — synchronizing caption navigation with
        // timeline context (mirrors the Playhead Panel's explicit Go To).
        contracts.onSelectLayer(layerId);
        jumpToTimeUs(startUs);
        contracts.onRevealTrack(trackId, layerId);
      }}
    />
  );
}

/// No contracts: the Marker Panel spans the whole project rather than the
/// focused composition, so it reads the summary straight off the store and
/// navigates through the same primitives the search palette uses.
export function MarkerPanelBody(_: PanelBodyProps) {
  return <MarkerPanel />;
}

export function RoleMixerPanelBody({ contracts, visible }: PanelBodyProps) {
  return <RoleMixerPanel onMutated={contracts.onMutated} visible={visible} />;
}

export function PlayheadPanelBody({ contracts, visible }: PanelBodyProps) {
  const comp = useOpenComposition();
  return (
    <PlayheadPanel
      tracks={comp?.tracks ?? []}
      links={comp?.links ?? []}
      selectedLayerId={contracts.selectedLayerId}
      fpsNum={comp?.fps_num ?? 30}
      fpsDen={comp?.fps_den ?? 1}
      visible={visible}
      onPick={(layerId, trackId) => {
        // Reveal without seeking: the near-playhead window stays put.
        contracts.onSelectLayer(layerId);
        contracts.onRevealTrack(trackId, layerId);
      }}
      onGoTo={(layerId, trackId, startUs) => {
        // Explicit navigation: seek the playhead and scroll into view.
        contracts.onSelectLayer(layerId);
        jumpToTimeUs(startUs);
        contracts.onRevealTrack(trackId, layerId);
      }}
      onRename={async (layerId, nextLabel) => {
        if (await tryMutate(() => updateLayer(layerId, { label: nextLabel }), "Rename layer")) {
          await contracts.onMutated();
        }
      }}
      onRestack={async (layerId, anchor, position) => {
        // One completed drag = one anchored restack op; the
        // actor owns the sole-occupant/split degradation and the undo entry.
        if (await tryMutate(() => restackLayer(layerId, anchor, position), "Restack layer")) {
          await contracts.onMutated();
        }
      }}
    />
  );
}

/// The History Panel owns its own scroller (sticky cursor follow) and pulls
/// the edit stack over its own IPC channel, so nothing about it rides the
/// summary the other bodies share.
export function HistoryPanelBody(_: PanelBodyProps) {
  return <HistoryPanel />;
}

/// No contracts, for the Marker Panel's reason: the Shots Panel resolves its
/// own subject from the selection and reads the shot channels itself.
export function ShotsPanelBody(_: PanelBodyProps) {
  return <ShotsPanel />;
}

/// The selected clip is what a click applies to; `visible` gates the reads
/// of looks and the library from main.
export function FiltersPanelBody({ contracts, visible }: PanelBodyProps) {
  return <FiltersPanel selectedLayerId={contracts.selectedLayerId} visible={visible} />;
}

/// Reads its cut/playhead/selection inputs from the stores inside
/// `applyTransition.ts`'s kernel, so the only contract it needs is the
/// refresh callback every renderer-initiated mutation must invoke.
export function TransitionsPanelBody({ contracts }: PanelBodyProps) {
  return <TransitionsPanel onMutated={contracts.onMutated} />;
}
