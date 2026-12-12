// @vitest-environment jsdom
// Editing's transport row tool segmented control (ADR 0169, ADR 0170):
// Selection, Blade and Text rendered as one shared `SegmentedControl` in the
// preview transport strip with live command gates, shortcut hints, keyboard
// roving navigation, focus release back to the preview region, and crop/hand
// suspension handling.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "../i18n";

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    shellGet: vi.fn().mockResolvedValue({ mode: "editing", zones: {}, drawer_tab: null }),
    shellSet: vi.fn().mockResolvedValue(undefined),
    logEmit: vi.fn().mockResolvedValue(undefined),
    appSettingsGet: vi.fn().mockResolvedValue({ playback_resolution: "full" }),
  };
});
vi.mock("@/bridge/events", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));
vi.mock("../preview/PreviewSurface", async () => {
  const { forwardRef } = await import("react");
  return {
    PreviewSurface: forwardRef(function PreviewSurfaceStub() {
      return <div data-testid="preview-surface-stub" />;
    }),
  };
});
vi.mock("../motifs/MotifProposalIndicator", () => ({
  MotifProposalIndicator: () => null,
}));
vi.mock("../timeline/Timeline", () => ({
  Timeline: () => <div data-testid="timeline-stub" />,
}));
vi.mock("./EditingDrawer", () => ({
  DrawerPanel: () => <div data-testid="drawer-stub" />,
}));
vi.mock("./SelectionBar", () => ({
  SelectionBar: () => <div data-testid="selection-bar-stub" />,
}));
vi.mock("../panels/AttributePanel", () => ({
  AttributePanel: () => <div data-testid="attribute-stub" />,
}));

import { projectHasLayers } from "../commands/appCommands";
import { registerCommandProvider, type CommandDef } from "../commands/registry";
import {
  SegmentedControl,
  type SegmentedControlItemDataAttributes,
} from "../components/SegmentedControl";
import type { LayerSummary, ProjectSummary, TrackSummary } from "../ipc";
import type { PanelContracts } from "../panels/PanelBodies";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { ariaKeyShortcut, resolveAccelerator } from "../shortcuts/match";
import type { OverrideMap } from "../shortcuts/useShortcuts";
import { beginCrop, endCrop } from "../state/cropEditingStore";
import { setTransportPlaying } from "../state/playbackStore";
import { useProjectStore } from "../state/projectStore";
import { activeTool, setTool } from "../state/toolStore";
import { summaryFixture } from "../testing/summaryFixture";
import { EditingMode } from "./EditingMode";
import { resetShellForTests, setShellMode } from "./shellStore";

const here = dirname(fileURLToPath(import.meta.url));
const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");
const previewCss = readFileSync(resolve(here, "../styles/preview.css"), "utf8");

let unregisterCommands: (() => void) | null = null;

function colorLayer(id = "layer-1"): LayerSummary {
  return {
    id,
    kind: "Color",
    label: null,
    t_start_us: 0,
    t_end_us: 2_000_000,
    enabled: true,
    locked: false,
    color_hint: "#cc2222",
    effects: [],
    params: {
      kind: "Color",
      color: { mode: "Static", value: { r: 200, g: 40, b: 40, a: 255 } },
      width: 1920,
      height: 1080,
    },
  } as LayerSummary;
}

function applyProject(layers: LayerSummary[]): ProjectSummary {
  const tracks: TrackSummary[] = [
    {
      id: "track-v1",
      kind: "Video",
      label: "A roll",
      enabled: true,
      locked: false,
      muted: false,
      solo: false,
      role: "a-roll",
      transient: false,
      layers,
    },
  ];
  const summary = summaryFixture({
    project_id: "proj-1",
    name: "Demo film",
    root: {
      width: 1920,
      height: 1080,
      fps_num: 30,
      fps_den: 1,
      duration_us: layers.length > 0 ? 2_000_000 : 0,
      tracks,
    },
  });
  useProjectStore.getState().apply(summary);
  return summary;
}

function makeContracts(
  summary: ProjectSummary,
  overrides: Partial<PanelContracts> = {},
): PanelContracts {
  return {
    summary,
    previewRef: { current: null },
    onSeek: vi.fn(),
    onTogglePlay: vi.fn(),
    previewDecodableOf: () => true,
    revealedTrackId: null,
    keybindings: {},
    importsById: new Map(),
    readinessById: new Map(),
    readinessOf: () => ({ ready: true }),
    optimizeById: new Map(),
    onMutated: vi.fn().mockResolvedValue(undefined),
    onImportMedia: vi.fn().mockResolvedValue(undefined),
    selectedLayerId: null,
    onSelectLayer: vi.fn(),
    onRevealTrack: vi.fn(),
    ...overrides,
  };
}

function registerToolCommands(
  spies?: {
    select?: () => void;
    blade?: () => void;
    text?: () => void;
  },
  include: readonly ("select" | "blade" | "text")[] = ["select", "blade", "text"],
): void {
  unregisterCommands?.();
  const defs: CommandDef[] = [];
  if (include.includes("select")) {
    defs.push({
      id: "selectTool",
      actionId: "selectTool",
      labelKey: "actions.select_tool",
      run: () => {
        setTool("select");
        spies?.select?.();
      },
    });
  }
  if (include.includes("blade")) {
    defs.push({
      id: "toggleBladeMode",
      actionId: "toggleBladeMode",
      labelKey: "actions.toggle_blade_mode",
      enabled: () => projectHasLayers(),
      run: () => {
        setTool("blade");
        spies?.blade?.();
      },
    });
  }
  if (include.includes("text")) {
    defs.push({
      id: "selectTextTool",
      actionId: "selectTextTool",
      labelKey: "actions.select_text_tool",
      enabled: () => projectHasLayers(),
      run: () => {
        setTool("text");
        spies?.text?.();
      },
    });
  }
  unregisterCommands = registerCommandProvider(() => defs);
}

function clickWithDetail(el: Element, detail: number): void {
  fireEvent(
    el,
    new MouseEvent("click", { detail, bubbles: true, cancelable: true }),
  );
}

function renderEditing(
  summary: ProjectSummary,
  options: {
    overrides?: OverrideMap;
    onOpenPalette?: () => void;
    onTogglePlay?: () => void;
  } = {},
) {
  const onOpenPalette = options.onOpenPalette ?? vi.fn();
  const onTogglePlay = options.onTogglePlay ?? vi.fn();
  const result = render(
    <ShortcutBindingsProvider overrides={options.overrides ?? {}}>
      <EditingMode
        contracts={makeContracts(summary, { onTogglePlay })}
        onOpenPalette={onOpenPalette}
      />
    </ShortcutBindingsProvider>,
  );
  return { ...result, onOpenPalette, onTogglePlay };
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  resetShellForTests();
  setShellMode("editing");
  setTool("select");
  endCrop();
  setTransportPlaying(false);
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  unregisterCommands?.();
  unregisterCommands = null;
  setTool("select");
  endCrop();
  setTransportPlaying(false);
  useProjectStore.getState().apply(null);
});

describe("Editing transport tools segmented control", () => {
  it("renders Selection, Blade and Text as one compact SegmentedControl with command hooks and localized labels", async () => {
    registerToolCommands();
    const summary = applyProject([colorLayer()]);
    renderEditing(summary);

    const transport = screen.getByRole("toolbar", { name: "Preview transport" });
    const segment = within(transport).getByRole("radiogroup", { name: "Tools" });
    expect(segment).toBe(screen.getByTestId("editing-tool-segment"));
    expect(segment.className).toContain("app-segmented");
    expect(segment.className).toContain("app-segmented--compact");
    expect(segment.className).toContain("editing-tool-segment");

    const radios = within(segment).getAllByRole("radio");
    expect(radios).toHaveLength(3);
    expect(radios.map((el) => el.getAttribute("data-tool-command"))).toEqual([
      "selectTool",
      "toggleBladeMode",
      "selectTextTool",
    ]);
    expect(radios.map((el) => el.getAttribute("data-value"))).toEqual([
      "select",
      "blade",
      "text",
    ]);

    const selectEl = screen.getByTestId("editing-tool-select");
    const bladeEl = screen.getByTestId("editing-tool-blade");
    const textEl = screen.getByTestId("editing-tool-text");

    expect(selectEl.getAttribute("aria-checked")).toBe("true");
    expect(selectEl.hasAttribute("data-checked")).toBe(true);
    expect(selectEl.getAttribute("aria-label")).toBe(i18n.t("actions.select_tool"));
    expect(selectEl.getAttribute("title")).toBe(`${i18n.t("actions.select_tool")} (V)`);
    expect(selectEl.getAttribute("aria-keyshortcuts")).toBe("V");

    expect(bladeEl.getAttribute("aria-checked")).toBe("false");
    expect(bladeEl.getAttribute("title")).toBe(`${i18n.t("actions.toggle_blade_mode")} (C)`);
    expect(bladeEl.getAttribute("aria-keyshortcuts")).toBe("C");

    expect(textEl.getAttribute("aria-checked")).toBe("false");
    expect(textEl.getAttribute("title")).toBe(`${i18n.t("actions.select_text_tool")} (T)`);
    expect(textEl.getAttribute("aria-keyshortcuts")).toBe("T");

    // Switching locale updates the transport toolbar, radiogroup and segment labels in place.
    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    expect(transport.getAttribute("aria-label")).toBe("Управление превью");
    expect(segment.getAttribute("aria-label")).toBe("Инструменты");
    expect(bladeEl.getAttribute("aria-label")).toBe(i18n.t("actions.toggle_blade_mode"));
    expect(bladeEl.getAttribute("title")).toBe(`${i18n.t("actions.toggle_blade_mode")} (C)`);
  });

  it("reflects custom keybinding overrides in tooltips and aria-keyshortcuts", () => {
    registerToolCommands();
    const summary = applyProject([colorLayer()]);
    renderEditing(summary, {
      overrides: {
        toggleBladeMode: ["Mod+Shift+B"],
        selectTextTool: [],
      },
    });

    const bladeEl = screen.getByTestId("editing-tool-blade");
    const textEl = screen.getByTestId("editing-tool-text");

    expect(bladeEl.getAttribute("title")).toBe(
      `${i18n.t("actions.toggle_blade_mode")} (${resolveAccelerator("Mod+Shift+B")})`,
    );
    expect(bladeEl.getAttribute("aria-keyshortcuts")).toBe(ariaKeyShortcut("Mod+Shift+B"));
    expect(textEl.getAttribute("title")).toBe(i18n.t("actions.select_text_tool"));
    expect(textEl.hasAttribute("aria-keyshortcuts")).toBe(false);
  });

  it("switches tools via command registry on click and arrow keys without leaking arrows to ancestor shortcuts", async () => {
    const user = userEvent.setup();
    const spies = { select: vi.fn(), blade: vi.fn(), text: vi.fn() };
    registerToolCommands(spies);
    const summary = applyProject([colorLayer()]);
    const ancestorKeyDown = vi.fn();

    render(
      <div onKeyDown={ancestorKeyDown}>
        <ShortcutBindingsProvider overrides={{}}>
          <EditingMode contracts={makeContracts(summary)} onOpenPalette={vi.fn()} />
        </ShortcutBindingsProvider>
      </div>,
    );

    const selectEl = screen.getByTestId("editing-tool-select");
    const bladeEl = screen.getByTestId("editing-tool-blade");
    const textEl = screen.getByTestId("editing-tool-text");

    // Clicking Blade runs its command and moves checked state; clicking it again is a no-op.
    await user.click(bladeEl);
    await waitFor(() => {
      expect(activeTool()).toBe("blade");
      expect(bladeEl.getAttribute("aria-checked")).toBe("true");
    });
    expect(selectEl.getAttribute("aria-checked")).toBe("false");
    expect(spies.blade).toHaveBeenCalledTimes(1);

    await user.click(bladeEl);
    expect(spies.blade).toHaveBeenCalledTimes(1);

    // Arrow navigation moves across tools, wraps at the end, and swallows keys.
    bladeEl.focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => {
      expect(activeTool()).toBe("text");
      expect(textEl.getAttribute("aria-checked")).toBe("true");
      expect(document.activeElement).toBe(textEl);
    });
    expect(spies.text).toHaveBeenCalledTimes(1);

    await user.keyboard("{ArrowRight}");
    await waitFor(() => {
      expect(activeTool()).toBe("select");
      expect(selectEl.getAttribute("aria-checked")).toBe("true");
      expect(document.activeElement).toBe(selectEl);
    });
    expect(spies.select).toHaveBeenCalledTimes(1);
    expect(ancestorKeyDown).not.toHaveBeenCalled();
  });

  it("releases focus back to the preview region on mouse click and keeps focus on keyboard activation", () => {
    registerToolCommands();
    const summary = applyProject([colorLayer()]);
    renderEditing(summary);

    const previewRegion = document.querySelector<HTMLElement>('.editing-preview[data-focus-region="preview"]');
    expect(previewRegion).not.toBeNull();

    const bladeEl = screen.getByTestId("editing-tool-blade");
    const textEl = screen.getByTestId("editing-tool-text");

    // Pointer click (detail > 0) returns focus to the enclosing preview region (ADR 0041).
    bladeEl.focus();
    clickWithDetail(bladeEl, 1);
    expect(activeTool()).toBe("blade");
    expect(document.activeElement).toBe(previewRegion);

    // Keyboard activation (detail === 0) keeps focus on the radio segment.
    textEl.focus();
    clickWithDetail(textEl, 0);
    expect(activeTool()).toBe("text");
    expect(document.activeElement).toBe(textEl);
  });

  it("disables Blade and Text when the project has no layers and re-enables them live when a layer arrives", async () => {
    const user = userEvent.setup();
    const spies = { select: vi.fn(), blade: vi.fn(), text: vi.fn() };
    registerToolCommands(spies);
    const emptySummary = applyProject([]);
    renderEditing(emptySummary);

    const selectEl = screen.getByTestId("editing-tool-select");
    const bladeEl = screen.getByTestId("editing-tool-blade");
    const textEl = screen.getByTestId("editing-tool-text");

    expect(selectEl.hasAttribute("data-disabled")).toBe(false);
    expect(bladeEl.getAttribute("aria-disabled")).toBe("true");
    expect(bladeEl.hasAttribute("data-disabled")).toBe(true);
    expect(textEl.getAttribute("aria-disabled")).toBe("true");
    expect(textEl.hasAttribute("data-disabled")).toBe(true);

    // Clicking a disabled tool runs nothing.
    await user.click(bladeEl);
    expect(spies.blade).not.toHaveBeenCalled();
    expect(activeTool()).toBe("select");

    // Adding a layer to the project store re-enables Blade and Text immediately.
    act(() => {
      applyProject([colorLayer()]);
    });
    expect(bladeEl.hasAttribute("data-disabled")).toBe(false);
    expect(bladeEl.getAttribute("aria-disabled")).not.toBe("true");
    expect(textEl.hasAttribute("data-disabled")).toBe(false);

    await user.click(textEl);
    await waitFor(() => {
      expect(activeTool()).toBe("text");
      expect(textEl.getAttribute("aria-checked")).toBe("true");
    });
  });

  it("clears the checked segment during crop overlay or Hand tool and lets clicking Selection restore it", async () => {
    const user = userEvent.setup();
    registerToolCommands();
    const summary = applyProject([colorLayer()]);
    renderEditing(summary);

    const selectEl = screen.getByTestId("editing-tool-select");
    const bladeEl = screen.getByTestId("editing-tool-blade");
    const textEl = screen.getByTestId("editing-tool-text");

    // Entering crop leaves every segment unchecked while keeping Selection as the tab stop.
    act(() => {
      beginCrop("layer-1");
    });
    expect(selectEl.getAttribute("aria-checked")).toBe("false");
    expect(bladeEl.getAttribute("aria-checked")).toBe("false");
    expect(textEl.getAttribute("aria-checked")).toBe("false");
    expect(selectEl.tabIndex).toBe(0);

    // Clicking Selection while cropping invokes selectTool, exits crop, and checks Selection.
    await user.click(selectEl);
    await waitFor(() => {
      expect(selectEl.getAttribute("aria-checked")).toBe("true");
    });

    // Arming Hand (outside the three-tool segment) also clears all checked states.
    act(() => {
      setTool("hand");
    });
    expect(selectEl.getAttribute("aria-checked")).toBe("false");
    expect(bladeEl.getAttribute("aria-checked")).toBe("false");
    expect(textEl.getAttribute("aria-checked")).toBe("false");

    await user.click(bladeEl);
    await waitFor(() => {
      expect(activeTool()).toBe("blade");
      expect(bladeEl.getAttribute("aria-checked")).toBe("true");
    });
  });

  it("omits unregistered commands and keeps the palette trigger and transport playback controls working", async () => {
    const user = userEvent.setup();
    const summary = applyProject([colorLayer()]);
    const { onOpenPalette, onTogglePlay } = renderEditing(summary);

    // No tool commands registered -> no empty radiogroup is rendered, palette button stays live.
    expect(screen.queryByTestId("editing-tool-segment")).toBeNull();

    const paletteBtn = document.querySelector<HTMLButtonElement>(".editing-palette");
    expect(paletteBtn).not.toBeNull();
    expect(paletteBtn?.getAttribute("aria-keyshortcuts")).toBe(ariaKeyShortcut("Mod+K"));
    await user.click(paletteBtn!);
    expect(onOpenPalette).toHaveBeenCalledTimes(1);

    // Play/pause reflects playback state via aria-pressed and returns focus to preview on mouse click.
    const playBtn = screen.getByRole("button", { name: i18n.t("transport.play_pause_hint") });
    expect(playBtn.getAttribute("aria-pressed")).toBe("false");
    const previewRegion = document.querySelector<HTMLElement>('.editing-preview[data-focus-region="preview"]');
    playBtn.focus();
    clickWithDetail(playBtn, 1);
    expect(onTogglePlay).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(previewRegion);

    act(() => {
      setTransportPlaying(true);
    });
    expect(playBtn.getAttribute("aria-pressed")).toBe("true");
  });

  it("forwards custom data-* attributes on SegmentedControl options while blocking reserved keys", () => {
    const hostile = {
      "data-tool-command": "selectTool",
      "data-empty": undefined,
      "data-value": "tampered",
      "data-testid": "tampered",
      "data-checked": "tampered",
      "data-disabled": "tampered",
      role: "tampered",
    } as unknown as SegmentedControlItemDataAttributes;

    render(
      <SegmentedControl
        value="select"
        onValueChange={() => {}}
        ariaLabel="Tools"
        options={[
          {
            value: "select",
            label: "Selection",
            testId: "seg-select",
            dataAttributes: hostile,
          },
          { value: "blade", label: "Blade" },
        ]}
      />,
    );

    const select = screen.getByTestId("seg-select");
    expect(select.getAttribute("data-tool-command")).toBe("selectTool");
    expect(select.hasAttribute("data-empty")).toBe(false);
    expect(select.getAttribute("data-value")).toBe("select");
    expect(select.getAttribute("role")).toBe("radio");
    expect(select.hasAttribute("data-disabled")).toBe(false);
  });

  it("replaces legacy transport tool rules with segmented-control sizing on design tokens", () => {
    expect(shellCss).not.toMatch(/\.editing-tool-group\b/);
    expect(shellCss).not.toMatch(/\.preview-transport\s+\.editing-tool\b/);
    expect(shellCss).toMatch(/\.editing-tool-segment\s*>\s*\.app-segmented-item\s*\{[^}]*--ui-px/);
    expect(previewCss).toMatch(/\.preview-transport\s*\{[^}]*min-height:\s*calc\(40 \* var\(--ui-px\)\)/);
    expect(previewCss).toMatch(/\.preview-transport\s+\.transport-buttons\s+button\s*\{[^}]*color:\s*var\(--foreground\)/);
  });
});
