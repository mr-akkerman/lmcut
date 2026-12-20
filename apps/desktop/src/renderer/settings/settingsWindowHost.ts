// The editor's side of the Settings window (ADR 0178): opening it on a
// section, knowing whether it is open, publishing the editor state it shows,
// and taking the keybindings it saves.

import { useEffect, useRef, useState } from "react";

import i18n from "../i18n";
import { emit, listen, type UnlistenFn } from "../bridge/events";
import type { KeybindingsMap } from "../ipc";
import {
  SETTINGS_WINDOW_EVENTS,
  SETTINGS_WINDOW_LABEL,
  SETTINGS_WINDOW_QUERY,
  type SettingsContext,
} from "../../shared/settingsWindow";
import { WIN_CLOSED_EVENT, WIN_OPENED_EVENT } from "../../shared/windowEvents";
import type { SettingsCategory } from "./SettingsPanel";

const WINDOW_OPTIONS = {
  width: 980,
  height: 700,
  minWidth: 720,
  minHeight: 520,
  resizable: true,
} as const;

/** Opens the Settings window on `category`, or raises the open one and moves
 *  it there. */
export async function openSettingsWindow(category: SettingsCategory): Promise<void> {
  if (await window.api.win.exists(SETTINGS_WINDOW_LABEL)) {
    await emit(SETTINGS_WINDOW_EVENTS.show, { category });
  } else {
    await window.api.win.create(SETTINGS_WINDOW_LABEL, {
      ...WINDOW_OPTIONS,
      title: i18n.t("settings.heading"),
      url: `/?${SETTINGS_WINDOW_QUERY}=${encodeURIComponent(category)}`,
    });
  }
  await window.api.win.act(SETTINGS_WINDOW_LABEL, "show");
  await window.api.win.act(SETTINGS_WINDOW_LABEL, "focus");
}

/** Subscribes to `events`, dropping them all if the caller unmounted first. */
function useEvents(subscribe: () => Array<Promise<UnlistenFn>>, deps: readonly unknown[]): void {
  useEffect(() => {
    let alive = true;
    let offs: UnlistenFn[] = [];
    void Promise.all(subscribe()).then((fns) => {
      if (alive) offs = fns;
      else for (const off of fns) off();
    }).catch((err) => console.warn("Settings window events unavailable:", err));
    return () => {
      alive = false;
      for (const off of offs) off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** Whether the Settings window is open now. */
export function useSettingsWindowOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    void window.api.win.exists(SETTINGS_WINDOW_LABEL).then((v) => { if (alive) setOpen(v); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  useEvents(() => [
    listen<{ label?: string }>(WIN_OPENED_EVENT, (e) => { if (e.payload?.label === SETTINGS_WINDOW_LABEL) setOpen(true); }),
    listen<{ label?: string }>(WIN_CLOSED_EVENT, (e) => { if (e.payload?.label === SETTINGS_WINDOW_LABEL) setOpen(false); }),
  ], []);
  return open;
}

/** Publishes `context` to the Settings window whenever it changes and
 *  whenever the window asks. `context` is read when published, so a caller
 *  passes a fresh object only when what it shows changed (`key`). */
export function usePublishSettingsContext(read: () => SettingsContext, key: string): void {
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    void emit(SETTINGS_WINDOW_EVENTS.context, readRef.current());
  }, [key]);
  useEvents(() => [
    listen(SETTINGS_WINDOW_EVENTS.contextRequest, () => {
      void emit(SETTINGS_WINDOW_EVENTS.context, readRef.current());
    }),
  ], []);
}

/** Takes the keybindings the Settings window saved. */
export function useKeybindingsFromSettingsWindow(apply: (next: KeybindingsMap) => void): void {
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useEvents(() => [
    listen<KeybindingsMap>(SETTINGS_WINDOW_EVENTS.keybindingsChanged, (e) => {
      if (isKeybindingsMap(e.payload)) applyRef.current(e.payload);
    }),
  ], []);
}

/** A broadcast payload is any window's word: only a map of string lists is
 *  taken as keybindings. */
export function isKeybindingsMap(v: unknown): v is KeybindingsMap {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  return Object.values(v).every((list) => Array.isArray(list) && list.every((k) => typeof k === "string"));
}
