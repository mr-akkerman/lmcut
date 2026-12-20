// The Settings window's root (ADR 0178): the settings panel filling its own
// OS window. App settings come through the shared settings stream; the
// editor's state (an open project's canvas, Screening, decode devices) comes
// from the editor's `settings:context`, asked for on mount.

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { wireAgentActivity } from "../agent/activityStore";
import { emit, listen, type UnlistenFn } from "../bridge/events";
import { keybindingsGet, type KeybindingsMap } from "../ipc";
import type { PreviewDecodeDevice } from "../render/decoder/session";
import {
  SETTINGS_WINDOW_EVENTS,
  type SettingsContext,
} from "../../shared/settingsWindow";
import { useProxyPrefStore } from "../state/proxyPreferenceStore";
import { wireDecodeComponent } from "./decodeComponentStore";
import type { CacheUsage } from "./PerformanceSection";
import { SETTINGS_CATEGORIES, SettingsPanel, type SettingsCategory } from "./SettingsPanel";

export function isSettingsCategory(v: unknown): v is SettingsCategory {
  return typeof v === "string" && (SETTINGS_CATEGORIES as readonly string[]).includes(v);
}

const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);

/** ⌘W on macOS, Ctrl+W elsewhere, by the key's place so any layout works. */
export function isCloseWindowChord(e: Pick<KeyboardEvent, "code" | "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac = isMac): boolean {
  if (e.altKey || e.shiftKey) return false;
  const modifier = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  return modifier && (e.code === "KeyW" || e.key.toLowerCase() === "w");
}

/** Closes the window on Esc, unless a dialog inside it is open (Esc is that
 *  dialog's), and always on ⌘W / Ctrl+W: let through, the chord would reach
 *  the editor's menu and close its project. */
function useCloseKeys(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isCloseWindowChord(e)) {
        e.preventDefault();
        window.close();
        return;
      }
      if (e.defaultPrevented || e.key !== "Escape") return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      e.preventDefault();
      window.close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

export function SettingsWindow({ initialCategory }: { initialCategory: SettingsCategory }) {
  const { t } = useTranslation();
  const [category, setCategory] = useState(initialCategory);
  const [request, setRequest] = useState(0);
  const [keybindings, setKeybindings] = useState<KeybindingsMap>({});
  const [context, setContext] = useState<SettingsContext | null>(null);
  // The panel waits for the editor's first word, so a Project section asked
  // for is there to open; an editor that never answers is not waited on.
  const [waited, setWaited] = useState(false);
  const devices = useRef<PreviewDecodeDevice[]>([]);
  const cacheUsage = useRef<CacheUsage>({ total: 0, limit: 0 });
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), 1500);
    return () => clearTimeout(timer);
  }, []);

  useCloseKeys();
  useEffect(() => { document.title = t("settings.heading"); }, [t]);
  useEffect(() => {
    keybindingsGet().then(setKeybindings).catch(() => {});
    void wireDecodeComponent();
    // The Agent section shows connections and activity from this store.
    let stop: (() => void) | undefined;
    let alive = true;
    void wireAgentActivity().then((off) => { if (alive) stop = off; else off(); }).catch(() => {});
    return () => { alive = false; stop?.(); };
  }, []);

  useEffect(() => {
    let alive = true;
    let offs: UnlistenFn[] = [];
    void Promise.all([
      listen<SettingsContext>(SETTINGS_WINDOW_EVENTS.context, (e) => {
        if (!isSettingsContext(e.payload)) return;
        devices.current = [...e.payload.decodeDevices];
        if (e.payload.cacheUsage) cacheUsage.current = e.payload.cacheUsage;
        if (typeof e.payload.preferProxies === "boolean") useProxyPrefStore.setState({ preferProxies: e.payload.preferProxies });
        setContext(e.payload);
      }),
      listen<{ category?: unknown }>(SETTINGS_WINDOW_EVENTS.show, (e) => {
        const next = e.payload?.category;
        if (!isSettingsCategory(next)) return;
        setCategory(next);
        setRequest((n) => n + 1);
      }),
    ]).then((fns) => {
      if (!alive) { for (const off of fns) off(); return; }
      offs = fns;
      // Asked after subscribing, so the answer is not missed; `ready` asks
      // again for the section the editor last wanted.
      void emit(SETTINGS_WINDOW_EVENTS.contextRequest, { ready: true });
    }).catch((err) => console.warn("Settings context unavailable:", err));
    return () => {
      alive = false;
      for (const off of offs) off();
    };
  }, []);

  // The Performance section polls this; each poll asks the editor for fresh
  // devices and reads the last ones it sent.
  const readDecodeDevices = useCallback((): PreviewDecodeDevice[] => {
    void emit(SETTINGS_WINDOW_EVENTS.contextRequest);
    return devices.current;
  }, []);
  const readCacheUsage = useCallback((): CacheUsage => cacheUsage.current, []);
  const onKeybindingsChanged = useCallback((next: KeybindingsMap) => {
    setKeybindings(next);
    void emit(SETTINGS_WINDOW_EVENTS.keybindingsChanged, next);
  }, []);
  // The editor publishes the new composition after the edit lands; asking
  // makes sure it does even if nothing else changed.
  const onCompositionChanged = useCallback(async () => {
    await emit(SETTINGS_WINDOW_EVENTS.contextRequest);
  }, []);

  if (context === null && !waited) return <div className="settings-window-loading" aria-busy="true" />;
  return (
    <SettingsPanel
      readDecodeDevices={readDecodeDevices}
      readCacheUsage={readCacheUsage}
      initialCategory={category}
      categoryRequest={request}
      keybindings={keybindings}
      onKeybindingsChanged={onKeybindingsChanged}
      screening={context?.screening ?? false}
      {...(context?.projectOpen ? { composition: context.composition, onCompositionChanged } : {})}
    />
  );
}

/** A broadcast payload is any window's word: only the shape the editor sends
 *  is taken. */
function isSettingsContext(v: unknown): v is SettingsContext {
  if (typeof v !== "object" || v === null) return false;
  const c = v as Partial<SettingsContext>;
  return typeof c.projectOpen === "boolean" && typeof c.screening === "boolean"
    && Array.isArray(c.decodeDevices) && (c.composition === null || (typeof c.composition === "object" && c.composition !== undefined));
}
