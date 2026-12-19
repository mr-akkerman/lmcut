// A project filter's WGSL source, read only, with a copy button (filters
// plan 21.14). Fetched from main on open: the summary carries no sources.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppDialog } from "../components/AppDialog";
import { Button } from "@/components/ui/button";
import { filtersUi } from "../ipc";
import { refusalText } from "../errors/tryMutate";

export function FilterSourceDialog({ filterId, name, onClose }: { filterId: string; name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [source, setSource] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    setSource(null);
    setErr(null);
    setCopied(false);
    filtersUi<{ source_wgsl: string }>("filter_source", { filter_id: filterId })
      .then((r) => { if (live) setSource(r.source_wgsl); })
      .catch((e) => { if (live) setErr(refusalText(e)); });
    return () => { live = false; };
  }, [filterId]);
  const copy = () => {
    if (source === null) return;
    void navigator.clipboard.writeText(source).then(() => setCopied(true), () => setCopied(false));
  };
  return (
    <AppDialog title={t("effects.source_title", { name })} onClose={onClose} panelClassName="settings-panel filter-source-panel">
      <div className="filter-source-body">
        {err ? <p className="settings-error">{err}</p> : (
          <pre className="filter-source-code" data-testid="filter-source-code" tabIndex={0}>{source ?? ""}</pre>
        )}
        <div className="filter-source-actions">
          <Button variant="outline" size="sm" disabled={source === null} onClick={copy} data-testid="filter-source-copy">
            {copied ? t("effects.source_copied") : t("effects.copy_source")}
          </Button>
        </div>
      </div>
    </AppDialog>
  );
}
