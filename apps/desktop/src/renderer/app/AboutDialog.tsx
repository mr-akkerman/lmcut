import { useEffect, useState } from "react";
import { Trans, useTranslation } from "react-i18next";

import { AppDialog } from "../components/AppDialog";
import { CardGroup } from "../components/CardGroup";
import { Button } from "@/components/ui/button";
import type { AppVersions } from "../../shared/ipc";
import {
  LICENSE_URL,
  openExternal,
  REPO_URL,
  THIRD_PARTY_NOTICES_URL,
} from "./links";

interface AboutDialogProps {
  onClose: () => void;
}

/// The Help → About box: brand, version identity (pulled from the main
/// process — the renderer bundle has no package.json access), author/license
/// lines inside a shared `CardGroup`, and a pinned copy action handing bug
/// reports a ready-made environment line (app / Electron / Chrome / platform).
export function AboutDialog({ onClose }: AboutDialogProps) {
  const { t } = useTranslation();
  const [versions, setVersions] = useState<AppVersions | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    window.api.app
      .versions()
      .then((next) => {
        if (alive) setVersions(next);
      })
      .catch(() => {
        // Version identity is informational; never block the dialog on it.
      });
    return () => {
      alive = false;
    };
  }, []);

  // "Copied" feedback reverts after a beat so the button is reusable.
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  const copyVersionInfo = () => {
    const info = versions
      ? `LMCut ${versions.app} | Electron ${versions.electron} | Chrome ${versions.chrome} | ${versions.platform} ${versions.arch}`
      : "LMCut";
    void navigator.clipboard
      .writeText(info)
      .then(() => setCopied(true))
      .catch(() => {
        // Clipboard can be unavailable (permissions); the copy is a courtesy.
      });
  };

  return (
    <AppDialog
      title={t("help.about")}
      onClose={onClose}
      panelClassName="settings-panel settings-panel--dialog about-dialog-panel"
    >
      <div className="settings-body dialog-body about-dialog">
        <div className="about-hero">
          <img
            className="about-logo"
            src="./icons/icon.svg"
            alt=""
            aria-hidden
            width={56}
            height={56}
          />
          <p className="about-name">{t("app.title")}</p>
          <p className="about-version">
            {t("help.version", { version: versions?.app ?? "…" })}
          </p>
        </div>
        <CardGroup className="about-info-card">
          <div className="about-info">
            <p className="about-meta">{t("help.developed_by")}</p>
            {/* License + notices lines carry inline links; Trans swaps the
                <mit>/<notices> tags in the locale strings for link buttons. */}
            <p className="about-meta">
              <Trans
                i18nKey="help.license_mit"
                components={{
                  mit: (
                    <button
                      type="button"
                      className="about-link"
                      onClick={() => openExternal(LICENSE_URL)}
                    />
                  ),
                }}
              />
            </p>
            <p className="about-meta">
              <Trans
                i18nKey="help.third_party"
                components={{
                  notices: (
                    <button
                      type="button"
                      className="about-link"
                      onClick={() => openExternal(THIRD_PARTY_NOTICES_URL)}
                    />
                  ),
                }}
              />
            </p>
          </div>
          <div className="about-info-link-row">
            <button
              type="button"
              className="about-link"
              onClick={() => openExternal(REPO_URL)}
            >
              {t("help.project_link")}
            </button>
          </div>
        </CardGroup>
      </div>
      <footer className="dialog-footer about-footer">
        <Button variant="secondary" size="lg" onClick={copyVersionInfo}>
          {copied ? t("help.copied") : t("help.copy_version")}
        </Button>
      </footer>
    </AppDialog>
  );
}
