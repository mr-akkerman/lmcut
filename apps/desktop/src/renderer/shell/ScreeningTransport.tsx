// Directing's player transport row (ADR 0169, ADR 0170): film timecode on the
// left (`ScreeningTimecode`), centred playback buttons (jump to start, play /
// pause, jump to end), and playback indicators plus root canvas resolution and
// frame rate on the right. Subscribes only to root metadata and playback phase,
// never to the per-frame playhead store, so playback causes zero React commits.
import type { MouseEvent as ReactMouseEvent } from "react";
import {
  LoaderCircleIcon,
  PauseIcon,
  PlayIcon,
  SkipBackIcon,
  SkipForwardIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppIcon } from "@/components/AppIcon";
import { blurAfterMouseActivation } from "@/components/blurAfterMouseActivation";
import { AudioPlaybackStatus } from "../preview/AudioPlaybackStatus";
import { DroppedFramesIndicator } from "../preview/DroppedFramesIndicator";
import { seekToClamped } from "../state/navigation";
import {
  transportPause,
  transportPlay,
  usePlaybackStore,
} from "../state/playbackStore";
import {
  compositionOrRoot,
  useProjectStore,
  type ProjectStoreState,
} from "../state/projectStore";
import { ScreeningTimecode } from "./ScreeningTimecode";

const rootOf = (s: ProjectStoreState) =>
  compositionOrRoot(s.summary, s.summary?.root_id ?? null);

export interface ScreeningTransportProps {
  /// False when the film has no clips yet; disables transport actions.
  hasContent?: boolean | undefined;
}

export function ScreeningTransport({
  hasContent = true,
}: ScreeningTransportProps) {
  const { t } = useTranslation();
  const width = useProjectStore((s) => rootOf(s)?.width ?? null);
  const height = useProjectStore((s) => rootOf(s)?.height ?? null);
  const fpsNum = useProjectStore((s) => rootOf(s)?.fps_num ?? null);
  const fpsDen = useProjectStore((s) => rootOf(s)?.fps_den ?? null);
  const durationUs = useProjectStore((s) => rootOf(s)?.duration_us ?? null);
  const phase = usePlaybackStore((s) => s.phase);
  const playbackError = usePlaybackStore((s) => s.error);

  if (
    width === null ||
    height === null ||
    fpsNum === null ||
    fpsDen === null ||
    durationUs === null
  ) {
    return null;
  }

  const playHint = t(
    phase === "error"
      ? "transport.retry_playback"
      : phase === "preparing"
        ? "transport.cancel_playback"
        : "transport.play_pause_hint",
  );
  const fpsLabel =
    fpsDen === 1
      ? t("project.fps_simple", { fps: fpsNum })
      : t("project.fps_rational", { fps: (fpsNum / fpsDen).toFixed(2) });
  const canvasMeta = t("project.canvas", { width, height, fps: fpsLabel });

  const handleJumpStart = (event: ReactMouseEvent<HTMLButtonElement>) => {
    seekToClamped(0);
    blurAfterMouseActivation(event);
  };

  const handleTogglePlay = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (usePlaybackStore.getState().requestedPlaying) transportPause();
    else transportPlay();
    blurAfterMouseActivation(event);
  };

  const handleJumpEnd = (event: ReactMouseEvent<HTMLButtonElement>) => {
    seekToClamped(durationUs);
    blurAfterMouseActivation(event);
  };

  return (
    <div
      className="screening-transport"
      role="toolbar"
      aria-label={t("shell.transport.label")}
      data-testid="screening-transport"
    >
      <ScreeningTimecode />
      <div className="screening-transport-buttons">
        <button
          type="button"
          className="screening-transport-button"
          data-testid="screening-transport-start"
          aria-label={t("transport.to_start_hint")}
          title={t("transport.to_start_hint")}
          disabled={!hasContent}
          onClick={handleJumpStart}
        >
          <AppIcon icon={SkipBackIcon} size="heading" aria-hidden />
        </button>
        <button
          type="button"
          className="screening-transport-button"
          data-testid="screening-transport-play"
          data-phase={phase}
          aria-label={playHint}
          aria-pressed={phase === "playing" ? true : phase === "paused" ? false : undefined}
          title={playHint}
          disabled={!hasContent}
          aria-busy={phase === "preparing"}
          onClick={handleTogglePlay}
        >
          {phase === "preparing" ? (
            <AppIcon
              icon={LoaderCircleIcon}
              size="heading"
              className="animate-spin"
              aria-hidden
            />
          ) : phase !== "playing" ? (
            <AppIcon icon={PlayIcon} size="heading" aria-hidden />
          ) : (
            <AppIcon icon={PauseIcon} size="heading" aria-hidden />
          )}
        </button>
        <button
          type="button"
          className="screening-transport-button"
          data-testid="screening-transport-end"
          aria-label={t("transport.to_end_hint")}
          title={t("transport.to_end_hint")}
          disabled={!hasContent || durationUs === 0}
          onClick={handleJumpEnd}
        >
          <AppIcon icon={SkipForwardIcon} size="heading" aria-hidden />
        </button>
      </div>
      <span className="screening-transport-meta-cell">
        <AudioPlaybackStatus phase={phase} error={playbackError} />
        <DroppedFramesIndicator />
        <span
          className="screening-transport-meta"
          data-testid="screening-transport-meta"
          aria-hidden="true"
        >
          {canvasMeta}
        </span>
      </span>
    </div>
  );
}
