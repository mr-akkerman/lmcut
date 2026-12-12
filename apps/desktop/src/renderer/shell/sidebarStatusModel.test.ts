// @vitest-environment jsdom
// Pure view-models for the floating sidebar footer status rows (ADR 0170):
// logged errors, system capability notices, and app updates (including macOS
// Squirrel.Mac staged self-updates) in both en-US and ru-RU.
import { beforeEach, describe, expect, it } from "vitest";

import type { AppNotice } from "../../shared/ipc";
import type { UpdateStatus } from "../../shared/updates";
import i18n from "../i18n";
import type { LogEntry } from "../ipc";
import {
  buildSidebarErrorsView,
  buildSidebarSystemStatusView,
  buildSidebarUpdateView,
  highestNoticeLevel,
} from "./sidebarStatusModel";

function makeLogEntry(patch: Partial<LogEntry> = {}): LogEntry {
  return {
    id: "log-1",
    ts: "2026-12-12T12:00:00.000Z",
    level: "error",
    category: { kind: "Export" },
    source: { kind: "System" },
    message: "Export failed: disk full",
    ...patch,
  };
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});

describe("buildSidebarErrorsView", () => {
  it("returns null when no errors are logged", () => {
    expect(
      buildSidebarErrorsView(i18n.t, { errorCount: 0, latestError: null }),
    ).toBeNull();
    expect(
      buildSidebarErrorsView(i18n.t, {
        errorCount: -2,
        latestError: makeLogEntry(),
      }),
    ).toBeNull();
  });

  it("renders count, translated latest error subtitle, and multiline tooltip", () => {
    const view = buildSidebarErrorsView(i18n.t, {
      errorCount: 1,
      latestError: makeLogEntry({
        message: "fallback message",
        i18n_key: "log.export_failed",
        i18n_args: { error: "disk full" },
      }),
    });

    expect(view).not.toBeNull();
    expect(view?.count).toBe(1);
    expect(view?.label).toBe("1 error");
    expect(view?.subtitle).toBe("Export failed: disk full");
    expect(view?.title).toBe(
      "1 error\nExport failed: disk full\nClick to open activity log",
    );
  });

  it("falls back to verbatim message or omits subtitle when latest error is absent", () => {
    const withRaw = buildSidebarErrorsView(i18n.t, {
      errorCount: 3,
      latestError: makeLogEntry({ message: "Codec init failed" }),
    });
    expect(withRaw?.label).toBe("3 errors");
    expect(withRaw?.subtitle).toBe("Codec init failed");

    const withoutLatest = buildSidebarErrorsView(i18n.t, {
      errorCount: 2,
      latestError: null,
    });
    expect(withoutLatest?.label).toBe("2 errors");
    expect(withoutLatest?.subtitle).toBeUndefined();
    expect(withoutLatest?.title).toBe("2 errors\nClick to open activity log");
  });

  it("localizes Russian plurals (1, 2, 5, 21) and translated error messages", async () => {
    await i18n.changeLanguage("ru-RU");

    const labels = [1, 2, 5, 21].map(
      (errorCount) =>
        buildSidebarErrorsView(i18n.t, { errorCount, latestError: null })?.label,
    );
    expect(labels).toEqual(["1 ошибка", "2 ошибки", "5 ошибок", "21 ошибка"]);

    const translated = buildSidebarErrorsView(i18n.t, {
      errorCount: 1,
      latestError: makeLogEntry({
        message: "Export failed: disk full",
        i18n_key: "log.export_failed",
        i18n_args: { error: "нет места" },
      }),
    });
    expect(translated?.subtitle).toBe("Ошибка экспорта: нет места");
    expect(translated?.title).toContain("Нажмите, чтобы открыть журнал действий");
  });
});

describe("buildSidebarSystemStatusView", () => {
  it("returns null when there are no capability notices", () => {
    expect(buildSidebarSystemStatusView(i18n.t, [])).toBeNull();
  });

  it("orders notice severities error > warn > info", () => {
    expect(
      highestNoticeLevel([{ level: "info", code: "native_decode_unavailable" }]),
    ).toBe("info");
    expect(
      highestNoticeLevel([
        { level: "info", code: "agent_skill_stale" },
        { level: "warn", code: "keyring_unavailable" },
      ]),
    ).toBe("warn");
    expect(
      highestNoticeLevel([
        { level: "warn", code: "keyring_unavailable" },
        { level: "error", code: "native_decode_unavailable" },
      ]),
    ).toBe("error");
  });

  it("picks the highest-severity notice for subtitle, tones, and tooltip breakdown", () => {
    const notices: AppNotice[] = [
      { level: "info", code: "agent_skill_stale" },
      { level: "warn", code: "keyring_unavailable" },
    ];
    const warnView = buildSidebarSystemStatusView(i18n.t, notices);
    expect(warnView).not.toBeNull();
    expect(warnView?.count).toBe(2);
    expect(warnView?.level).toBe("warn");
    expect(warnView?.label).toBe("System 2");
    expect(warnView?.iconTone).toBe("warning");
    expect(warnView?.dotTone).toBe("warning");
    expect(warnView?.subtitle).toBe(
      i18n.t("app_notice.keyring_unavailable.title"),
    );
    expect(warnView?.title).toContain(
      i18n.t("app_notice.keyring_unavailable.title"),
    );
    expect(warnView?.title).toContain(
      i18n.t("app_notice.agent_skill_stale.title"),
    );

    const errView = buildSidebarSystemStatusView(i18n.t, [
      ...notices,
      { level: "error", code: "native_decode_unavailable" },
    ]);
    expect(errView?.level).toBe("error");
    expect(errView?.iconTone).toBe("error");
    expect(errView?.dotTone).toBe("error");
    expect(errView?.subtitle).toBe(
      i18n.t("app_notice.native_decode_unavailable.title"),
    );

    const infoView = buildSidebarSystemStatusView(i18n.t, [
      { level: "info", code: "unknown_notice_code" },
    ]);
    expect(infoView?.level).toBe("info");
    expect(infoView?.iconTone).toBe("default");
    expect(infoView?.dotTone).toBe("accent");
    expect(infoView?.subtitle).toBe("unknown_notice_code");
  });

  it("localizes System label and notice titles in Russian", async () => {
    await i18n.changeLanguage("ru-RU");
    const view = buildSidebarSystemStatusView(i18n.t, [
      { level: "warn", code: "keyring_unavailable" },
    ]);
    expect(view?.label).toBe("Система: 1");
    expect(view?.subtitle).toBe(i18n.t("app_notice.keyring_unavailable.title"));
    expect(view?.title).toContain("Пункты состояния системы");
  });
});

describe("buildSidebarUpdateView", () => {
  it("hides when idle unless showWhenIdle is enabled", () => {
    expect(buildSidebarUpdateView(i18n.t, null, false)).toBeNull();

    const idleDev = buildSidebarUpdateView(i18n.t, null, true);
    expect(idleDev).not.toBeNull();
    expect(idleDev?.available).toBe(false);
    expect(idleDev?.phase).toBe("idle");
    expect(idleDev?.label).toBe("Check for Updates…");
    expect(idleDev?.muted).toBe(true);
    expect(idleDev?.dotTone).toBeUndefined();
    expect(idleDev?.dotPulse).toBe(false);
  });

  it("describes available, downloading, ready, macOS staged, restarting, and error phases", () => {
    const cases: Array<{
      status: UpdateStatus;
      subtitle: string;
      title: string;
      iconTone: "accent" | "error";
      subtitleTone: "muted" | "error";
      dotTone: "accent" | "error";
      dotPulse: boolean;
      staged: boolean;
    }> = [
      {
        status: { phase: "available", version: "2.0.0" },
        subtitle: "2.0.0 is available",
        title: "A new version is available",
        iconTone: "accent",
        subtitleTone: "muted",
        dotTone: "accent",
        dotPulse: false,
        staged: false,
      },
      {
        status: { phase: "downloading", version: "2.0.0", percent: 42 },
        subtitle: "Downloading 2.0.0… 42%",
        title: "Downloading 2.0.0… 42%",
        iconTone: "accent",
        subtitleTone: "muted",
        dotTone: "accent",
        dotPulse: true,
        staged: false,
      },
      {
        status: { phase: "ready", version: "2.0.0" },
        subtitle: "2.0.0 is ready to install",
        title: "2.0.0 is ready to install",
        iconTone: "accent",
        subtitleTone: "muted",
        dotTone: "accent",
        dotPulse: false,
        staged: false,
      },
      {
        status: { phase: "ready", version: "2.0.0", staged: true },
        subtitle: "2.0.0 installs on quit",
        title: "2.0.0 installs on quit",
        iconTone: "accent",
        subtitleTone: "muted",
        dotTone: "accent",
        dotPulse: false,
        staged: true,
      },
      {
        status: { phase: "restarting", version: "2.0.0" },
        subtitle: "Saving and restarting…",
        title: "Saving and restarting…",
        iconTone: "accent",
        subtitleTone: "muted",
        dotTone: "accent",
        dotPulse: true,
        staged: false,
      },
      {
        status: { phase: "error", version: "2.0.0" },
        subtitle: "Could not download 2.0.0",
        title: "Could not download 2.0.0",
        iconTone: "error",
        subtitleTone: "error",
        dotTone: "error",
        dotPulse: false,
        staged: false,
      },
    ];

    for (const c of cases) {
      const view = buildSidebarUpdateView(i18n.t, c.status, false);
      expect(view).not.toBeNull();
      expect(view?.available).toBe(true);
      expect(view?.label).toBe("Update available");
      expect(view?.subtitle).toBe(c.subtitle);
      expect(view?.title).toBe(c.title);
      expect(view?.iconTone).toBe(c.iconTone);
      expect(view?.subtitleTone).toBe(c.subtitleTone);
      expect(view?.dotTone).toBe(c.dotTone);
      expect(view?.dotPulse).toBe(c.dotPulse);
      expect(view?.staged).toBe(c.staged);
      expect(view?.muted).toBe(false);
      // Subtitle already occupies aria-describedby, so dotLabel is omitted to
      // avoid announcing the phase twice.
      expect(view?.dotLabel).toBeUndefined();
    }
  });

  it("localizes macOS staged update copy in Russian", async () => {
    await i18n.changeLanguage("ru-RU");
    const view = buildSidebarUpdateView(
      i18n.t,
      { phase: "ready", version: "2.0.0", staged: true },
      false,
    );
    expect(view?.label).toBe("Доступно обновление");
    expect(view?.subtitle).toBe("Версия 2.0.0 установится при выходе");
    expect(view?.title).toBe("Версия 2.0.0 установится при выходе");
  });
});
