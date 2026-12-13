import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { AppDialog } from "../components/AppDialog";
import { AppInput } from "../components/AppInput";
import { CardGroup, CardGroupRow } from "../components/CardGroup";
import { Button } from "../components/ui/button";
import { groupsRename } from "../ipc";
import { tryMutate } from "../errors/tryMutate";

/// Name a Group's composition. Writes `groups_rename`, not the clip's label: a
/// Group has both, and this surface names the composition every instance of it
/// shows.
export function RenameGroupDialog({
  compositionId,
  displayName,
  storedLabel,
  onClose,
  onMutated,
}: {
  compositionId: string;
  /// The name the card shows, stored or derived — the field's placeholder.
  displayName: string;
  /// The composition's OWN label, `null` while the name is derived — the field
  /// seeds from this rather than from the displayed name, so opening the dialog
  /// on an unnamed Group offers an empty field with `Group N` as its placeholder
  /// instead of pre-filling a name the user never typed.
  storedLabel: string | null;
  onClose: () => void;
  onMutated: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const [name, setName] = useState(storedLabel ?? "");
  const [saving, setSaving] = useState(false);

  const commit = async () => {
    if (saving) return;
    const next = name.trim();
    // Blank clears the name back to the derived one; unchanged is an actor-level
    // no-op with no history row, so there is nothing to send.
    if (next !== (storedLabel ?? "")) {
      setSaving(true);
      const ok = await tryMutate(
        () => groupsRename(compositionId, next || null),
        "groups_rename",
      );
      if (!ok) {
        setSaving(false);
        return;
      }
      try {
        await onMutated();
      } catch {
        setSaving(false);
        return;
      }
    }
    onClose();
  };

  return (
    <AppDialog
      title={t("media_pool.groups_rename_title")}
      onClose={saving ? undefined : onClose}
      panelClassName="settings-panel settings-panel--dialog rename-group-dialog"
    >
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          void commit();
        }}
      >
        <div className="settings-body dialog-body">
          <CardGroup>
            <CardGroupRow
              stacked
              label={t("media_pool.groups_rename_label")}
              htmlFor={inputId}
            >
              <AppInput
                id={inputId}
                autoFocus
                value={name}
                placeholder={displayName}
                ariaLabel={t("media_pool.groups_rename_label")}
                disabled={saving}
                onValueChange={setName}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && !saving) {
                    e.preventDefault();
                    void commit();
                  }
                }}
              />
            </CardGroupRow>
          </CardGroup>
        </div>
        <footer className="dialog-footer">
          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={saving}
            onClick={onClose}
          >
            {t("media_pool.remove_cancel")}
          </Button>
          <Button type="submit" variant="default" size="lg" disabled={saving}>
            {t("media_pool.groups_rename_confirm")}
          </Button>
        </footer>
      </form>
    </AppDialog>
  );
}
