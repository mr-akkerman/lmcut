import { useTranslation } from "react-i18next";
import { Crosshair } from "lucide-react";
import { AppIcon } from "@/components/AppIcon";
import { AppSelect } from "../components/AppSelect";
import { AppSwitch } from "../components/AppSwitch";
import { tryMutate } from "../errors/tryMutate";
import { updateEffect, updateLayerParamTrack, type EffectView, type LayerSummary } from "../ipc";
import { effectMaskDescriptor } from "../keyframe/channels";
import { effectMaskKey, type MaskField } from "../../shared/effects/mask";
import { resolveAnimated } from "../render/animated";
import { beginMaskEdit, endMaskEdit, useMaskEditingStore } from "../state/maskEditingStore";
import { InspectorAnimField } from "./InspectorAnimField";
import { autoKeyTrack } from "../keyframe/autoKey";

const NUMBER_FIELDS: readonly MaskField[] = ["x", "y", "w", "h", "rotation", "feather"];

/// Where a visual effect applies (ADR 0176): none, a rectangle or an ellipse
/// of the layer's frame, its fields keyframeable like any param, and a button
/// that shows its handles on the preview canvas.
export function EffectMaskFields({ layer, effect, index, disabled, tInLayerUs, playheadInSpan, onMutated }: {
  layer: LayerSummary;
  effect: EffectView;
  index: number;
  disabled: boolean;
  tInLayerUs: number;
  playheadInSpan: boolean;
  onMutated: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const editing = useMaskEditingStore((s) => s.effectId === effect.id && s.layerId === layer.id);
  const mask = effect.mask ?? null;
  const setShape = (v: string) => void tryMutate(async () => {
    if (v === "none") {
      if (editing) endMaskEdit();
      await updateEffect(layer.id, effect.id, { mask: null });
    } else {
      await updateEffect(layer.id, effect.id, { mask: { shape: v as "rect" | "ellipse" } });
      beginMaskEdit(layer.id, effect.id);
    }
    await onMutated();
  }, "Edit effect mask");
  const invert = mask ? resolveAnimated(mask.invert, tInLayerUs, 0) >= 0.5 : false;
  return (
    <>
      <div className="prop-field" data-testid={`effect-mask-${index}`}>
        <span className="prop-field-label">{t("effects.mask.heading")}</span>
        <div className="prop-field-control prop-effect-mask-control">
          <AppSelect
            value={mask?.shape ?? "none"}
            disabled={disabled}
            ariaLabel={t("effects.mask.heading")}
            onValueChange={(v) => { if (v) setShape(v); }}
            options={[
              { value: "none", label: t("effects.mask.none") },
              { value: "rect", label: t("effects.mask.rect") },
              { value: "ellipse", label: t("effects.mask.ellipse") },
            ]}
          />
          {mask && (
            <button
              type="button"
              className="app-color-pick"
              data-testid={`effect-mask-edit-${index}`}
              aria-pressed={editing}
              aria-label={t("effects.mask.edit")}
              title={t("effects.mask.edit")}
              disabled={disabled}
              onClick={() => (editing ? endMaskEdit() : beginMaskEdit(layer.id, effect.id))}
            >
              <AppIcon icon={Crosshair} size="body" />
            </button>
          )}
        </div>
      </div>
      {mask && NUMBER_FIELDS.map((f) => {
        const desc = effectMaskDescriptor(effect, f)!;
        return (
          <div className="prop-effect-param" key={f} data-testid={`effect-mask-${effect.id}-${f}`}>
            <InspectorAnimField layer={layer} desc={desc} tInLayerUs={tInLayerUs} playheadInSpan={playheadInSpan} onMutated={onMutated} />
          </div>
        );
      })}
      {mask && (
        <div className="prop-field" data-testid={`effect-mask-invert-${index}`}>
          <span className="prop-field-label">{t("effects.mask.invert")}</span>
          <div className="prop-field-control">
            <AppSwitch
              checked={invert}
              disabled={disabled}
              ariaLabel={t("effects.mask.invert")}
              onCheckedChange={(on) => void tryMutate(
                () => updateLayerParamTrack(layer.id, effectMaskKey(effect.id, "invert"), autoKeyTrack(mask.invert, tInLayerUs, on ? 1 : 0)).then(onMutated),
                "Edit effect mask",
              )}
            />
          </div>
        </div>
      )}
    </>
  );
}
