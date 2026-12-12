// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EyeIcon, FilmIcon, ScissorsIcon } from "lucide-react";
import { FOCUS_REGION_ATTR } from "../focus/focusRegion";
import { AppIcon } from "./AppIcon";
import {
  SidebarRow,
  type SidebarRowDotTone,
  type SidebarRowIconTone,
  type SidebarRowSubtitleTone,
} from "./SidebarRow";

afterEach(cleanup);

function clickWithDetail(el: Element, detail: number): void {
  fireEvent(
    el,
    new MouseEvent("click", { detail, bubbles: true, cancelable: true }),
  );
}

describe("SidebarRow", () => {
  it("renders a button with icon, label, and decorative shortcut excluded from the accessible name", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <SidebarRow
        icon={<AppIcon icon={EyeIcon} size="heading" aria-hidden />}
        iconTone="accent"
        label="Directing"
        shortcut="⌘1"
        keyShortcuts="Meta+1"
        active
        aria-current="page"
        data-testid="directing-row"
        onClick={onClick}
      />,
    );

    const button = screen.getByRole("button", { name: "Directing" }) as HTMLButtonElement;
    expect(button).toBe(screen.getByTestId("directing-row"));
    expect(button.type).toBe("button");
    expect(button.className).toContain("app-sidebar-row");
    expect(button.hasAttribute("data-active")).toBe(true);
    expect(button.getAttribute("aria-current")).toBe("page");
    expect(button.getAttribute("aria-keyshortcuts")).toBe("Meta+1");

    const iconWrap = button.querySelector(".app-sidebar-row-icon");
    expect(iconWrap?.getAttribute("aria-hidden")).toBe("true");
    expect(iconWrap?.className).toContain("app-sidebar-row-icon--accent");

    const labelEl = button.querySelector(".app-sidebar-row-label");
    expect(labelEl?.textContent).toBe("Directing");

    const kbd = button.querySelector("kbd.app-sidebar-row-shortcut");
    expect(kbd?.textContent).toBe("⌘1");
    expect(kbd?.getAttribute("aria-hidden")).toBe("true");

    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("renders a two-line row where subtitle stays in aria-describedby without altering the accessible name", () => {
    const subtitleTones: readonly SidebarRowSubtitleTone[] = [
      "muted",
      "agent",
      "accent",
      "success",
      "warning",
      "error",
    ];
    render(
      <>
        {subtitleTones.map((tone) => (
          <SidebarRow
            key={tone}
            icon={<AppIcon icon={FilmIcon} size="heading" aria-hidden />}
            label={`Project ${tone}`}
            subtitle={`Status: ${tone}`}
            subtitleTone={tone}
            aria-describedby="external-hint"
          />
        ))}
      </>,
    );

    for (const tone of subtitleTones) {
      const button = screen.getByRole("button", { name: `Project ${tone}` });
      const labelEl = button.querySelector(".app-sidebar-row-label");
      const subtitleEl = button.querySelector(".app-sidebar-row-subtitle");

      expect(labelEl?.id).toBeTruthy();
      expect(button.getAttribute("aria-labelledby")).toBe(labelEl?.id);
      expect(subtitleEl?.id).toBeTruthy();
      expect(subtitleEl?.textContent).toBe(`Status: ${tone}`);

      const describedBy = (button.getAttribute("aria-describedby") ?? "").split(/\s+/);
      expect(describedBy).toContain("external-hint");
      expect(describedBy).toContain(subtitleEl?.id);

      if (tone === "muted") {
        expect(subtitleEl?.className).toBe("app-sidebar-row-subtitle");
      } else {
        expect(subtitleEl?.className).toContain(`app-sidebar-row-subtitle--${tone}`);
      }
    }
  });

  it("supports status dots with default agent tone, explicit tones, pulse, and accessible dotLabel", () => {
    const tones: readonly SidebarRowDotTone[] = [
      "agent",
      "accent",
      "success",
      "warning",
      "error",
      "muted",
    ];
    render(
      <>
        <SidebarRow label="Default dot" dot dotPulse dotLabel="Agent working" />
        <SidebarRow label="No dot" dot={false} dotLabel="Should not render" />
        {tones.map((tone) => (
          <SidebarRow
            key={tone}
            label={`Dot ${tone}`}
            dot={tone}
            dotLabel={`Tone ${tone}`}
          />
        ))}
      </>,
    );

    const defaultBtn = screen.getByRole("button", { name: "Default dot" });
    const defaultDot = defaultBtn.querySelector(".app-sidebar-row-dot") as HTMLElement | null;
    expect(defaultDot?.dataset.dotTone).toBe("agent");
    expect(defaultDot?.getAttribute("aria-hidden")).toBe("true");
    expect(defaultDot?.className).toContain("app-sidebar-row-dot--pulse");
    const defaultDescId = defaultBtn.getAttribute("aria-describedby");
    expect(defaultDescId).toBeTruthy();
    expect(document.getElementById(defaultDescId ?? "")?.textContent).toBe("Agent working");

    const noDotBtn = screen.getByRole("button", { name: "No dot" });
    expect(noDotBtn.querySelector(".app-sidebar-row-dot")).toBeNull();
    expect(noDotBtn.querySelector(".app-sidebar-row-sr-desc")).toBeNull();
    expect(noDotBtn.hasAttribute("aria-describedby")).toBe(false);

    for (const tone of tones) {
      const btn = screen.getByRole("button", { name: `Dot ${tone}` });
      const dotEl = btn.querySelector(".app-sidebar-row-dot") as HTMLElement | null;
      expect(dotEl?.dataset.dotTone).toBe(tone);
      if (tone === "agent") {
        expect(dotEl?.className).not.toContain("app-sidebar-row-dot--agent");
      } else {
        expect(dotEl?.className).toContain(`app-sidebar-row-dot--${tone}`);
      }
    }
  });

  it("supports icon tones, muted rows, indented icon-less rows, trailing slot, and ignores non-renderable slots", () => {
    const iconTones: readonly SidebarRowIconTone[] = ["default", "accent", "agent", "muted"];
    render(
      <>
        {iconTones.map((tone) => (
          <SidebarRow
            key={tone}
            icon={<AppIcon icon={ScissorsIcon} size="heading" aria-hidden />}
            iconTone={tone}
            label={`Icon ${tone}`}
          />
        ))}
        <SidebarRow label="Show all" muted indent data-testid="show-all" />
        <SidebarRow
          icon={<AppIcon icon={FilmIcon} size="heading" aria-hidden />}
          label="With icon and indent"
          indent
          data-testid="icon-with-indent"
        />
        <SidebarRow
          label="Performance"
          trailing={<span data-testid="beta-badge">beta</span>}
          data-testid="with-trailing"
        />
        <SidebarRow
          label="Zero slots"
          subtitle={0}
          trailing={0}
          data-testid="zero-slots"
        />
        <SidebarRow
          label="Empty slots"
          icon={[false, null, ""]}
          subtitle="   "
          trailing={[false, undefined]}
          data-testid="empty-slots"
        />
      </>,
    );

    for (const tone of iconTones) {
      const btn = screen.getByRole("button", { name: `Icon ${tone}` });
      const wrap = btn.querySelector(".app-sidebar-row-icon");
      if (tone === "default") {
        expect(wrap?.className).toBe("app-sidebar-row-icon");
      } else {
        expect(wrap?.className).toContain(`app-sidebar-row-icon--${tone}`);
      }
    }

    const showAll = screen.getByTestId("show-all");
    expect(showAll.hasAttribute("data-muted")).toBe(true);
    expect(showAll.className).toContain("app-sidebar-row--muted");
    expect(showAll.className).toContain("app-sidebar-row--indent");

    // Indent is ignored when an icon is present.
    const iconWithIndent = screen.getByTestId("icon-with-indent");
    expect(iconWithIndent.className).not.toContain("app-sidebar-row--indent");

    const withTrailing = screen.getByTestId("with-trailing");
    expect(withTrailing.querySelector(".app-sidebar-row-trailing")).not.toBeNull();
    expect(screen.getByTestId("beta-badge").textContent).toBe("beta");

    // Numeric 0 is renderable content and must not be dropped.
    const zeroSlots = screen.getByTestId("zero-slots");
    expect(zeroSlots.querySelector(".app-sidebar-row-subtitle")?.textContent).toBe("0");
    expect(zeroSlots.querySelector(".app-sidebar-row-trailing")?.textContent).toBe("0");

    // Falsy arrays and whitespace-only subtitles render no empty wrappers.
    const emptySlots = screen.getByTestId("empty-slots");
    expect(emptySlots.querySelector(".app-sidebar-row-icon")).toBeNull();
    expect(emptySlots.querySelector(".app-sidebar-row-subtitle")).toBeNull();
    expect(emptySlots.querySelector(".app-sidebar-row-trailing")).toBeNull();
  });

  it("supports collapsed icon-rail mode with intact accessible name, fallback tooltips, and status dot", () => {
    render(
      <>
        <SidebarRow
          icon={<AppIcon icon={EyeIcon} size="heading" aria-hidden />}
          label="Directing"
          shortcut="⌘1"
          collapsed
          indent
          data-testid="collapsed-shortcut"
        />
        <SidebarRow
          icon={<AppIcon icon={FilmIcon} size="heading" aria-hidden />}
          label="Demo film"
          subtitle="Agent working"
          dot="agent"
          collapsed
          data-testid="collapsed-dot"
        />
        <SidebarRow
          icon={<AppIcon icon={ScissorsIcon} size="heading" aria-hidden />}
          label="Editing"
          shortcut="⌘2"
          title="Switch to Editing"
          collapsed
          data-testid="collapsed-explicit-title"
        />
        <SidebarRow
          icon={<AppIcon icon={FilmIcon} size="heading" aria-hidden />}
          label={<span>Custom node</span>}
          ariaLabel="Media Pool"
          collapsed
          data-testid="collapsed-jsx-label"
        />
      </>,
    );

    const directing = screen.getByRole("button", { name: "Directing" });
    expect(directing).toBe(screen.getByTestId("collapsed-shortcut"));
    expect(directing.hasAttribute("data-collapsed")).toBe(true);
    expect(directing.className).toContain("app-sidebar-row--collapsed");
    expect(directing.className).not.toContain("app-sidebar-row--indent");
    expect(directing.getAttribute("title")).toBe("Directing (⌘1)");

    const demo = screen.getByRole("button", { name: "Demo film" });
    expect(demo).toBe(screen.getByTestId("collapsed-dot"));
    expect(demo.getAttribute("title")).toBe("Demo film");
    expect(demo.querySelector(".app-sidebar-row-dot")).not.toBeNull();

    const editing = screen.getByRole("button", { name: "Editing" });
    expect(editing).toBe(screen.getByTestId("collapsed-explicit-title"));
    expect(editing.getAttribute("title")).toBe("Switch to Editing");

    const media = screen.getByRole("button", { name: "Media Pool" });
    expect(media).toBe(screen.getByTestId("collapsed-jsx-label"));
    expect(media.getAttribute("title")).toBe("Media Pool");
  });

  it("keeps visual active state independent of ARIA state and forwards tab/toggle semantics", () => {
    render(
      <div role="tablist" aria-orientation="vertical">
        <SidebarRow
          role="tab"
          aria-selected
          active
          tabIndex={0}
          aria-controls="panel-general"
          label="General"
        />
        <SidebarRow
          role="tab"
          aria-selected={false}
          tabIndex={-1}
          label="Keyboard"
        />
      </div>,
    );

    const general = screen.getByRole("tab", { name: "General" });
    expect(general.getAttribute("aria-selected")).toBe("true");
    expect(general.hasAttribute("aria-current")).toBe(false);
    expect(general.hasAttribute("data-active")).toBe(true);
    expect(general.getAttribute("aria-controls")).toBe("panel-general");
    expect(general.tabIndex).toBe(0);

    const keyboard = screen.getByRole("tab", { name: "Keyboard" });
    expect(keyboard.getAttribute("aria-selected")).toBe("false");
    expect(keyboard.hasAttribute("data-active")).toBe(false);
    expect(keyboard.tabIndex).toBe(-1);
  });

  it("disables clicks and context menus when disabled and supports non-interactive as=div rows with ref forwarding", async () => {
    const user = userEvent.setup();
    const onDisabledClick = vi.fn();
    const onDisabledContext = vi.fn();
    const onStaticContext = vi.fn();
    const buttonRef = createRef<HTMLElement>();
    const divRef = createRef<HTMLElement>();

    render(
      <>
        <SidebarRow
          ref={buttonRef}
          label="Disabled action"
          disabled
          onClick={onDisabledClick}
          onContextMenu={onDisabledContext}
        />
        <SidebarRow
          ref={divRef}
          as="div"
          label="2 background tasks"
          subtitle="Transcribing · 64%"
          dot="agent"
          dotLabel="Running"
          data-testid="static-row"
          onContextMenu={onStaticContext}
        />
        <SidebarRow
          as="div"
          label="Disabled static"
          disabled
          data-testid="disabled-static-row"
          onContextMenu={onDisabledContext}
        />
      </>,
    );

    const disabledBtn = screen.getByRole("button", { name: "Disabled action" }) as HTMLButtonElement;
    expect(buttonRef.current).toBe(disabledBtn);
    expect(disabledBtn.disabled).toBe(true);
    expect(disabledBtn.hasAttribute("data-disabled")).toBe(true);
    await user.click(disabledBtn);
    fireEvent.click(disabledBtn);
    fireEvent.contextMenu(disabledBtn);
    expect(onDisabledClick).not.toHaveBeenCalled();
    expect(onDisabledContext).not.toHaveBeenCalled();

    const staticRow = screen.getByTestId("static-row");
    expect(divRef.current).toBe(staticRow);
    expect(staticRow.tagName).toBe("DIV");
    expect(staticRow.hasAttribute("type")).toBe(false);
    expect(staticRow.hasAttribute("disabled")).toBe(false);
    // Generic div without an explicit role does not attach auto aria-labelledby
    // and keeps dotLabel inline in .sr-only for screen-reader traversal.
    expect(staticRow.hasAttribute("aria-labelledby")).toBe(false);
    expect(staticRow.querySelector(".sr-only")?.textContent).toBe("Running");
    fireEvent.contextMenu(staticRow);
    expect(onStaticContext).toHaveBeenCalledTimes(1);

    const disabledStatic = screen.getByTestId("disabled-static-row");
    expect(disabledStatic.getAttribute("aria-disabled")).toBe("true");
    expect(disabledStatic.hasAttribute("data-disabled")).toBe(true);
    fireEvent.contextMenu(disabledStatic);
    expect(onDisabledContext).not.toHaveBeenCalled();
  });

  it("releases focus to the focus region on mouse click unless onClick moves focus or opt-out is set, and keeps focus on keyboard activation", () => {
    const onNormalClick = vi.fn();
    render(
      <div>
        <input data-testid="target-input" />
        <div
          {...{ [FOCUS_REGION_ATTR]: "media" }}
          tabIndex={-1}
          data-testid="sidebar-region"
        >
          <SidebarRow label="Media" onClick={onNormalClick} />
          <SidebarRow
            label="Focus input"
            onClick={() => {
              screen.getByTestId("target-input").focus();
            }}
          />
          <SidebarRow
            label="Keep focus"
            releaseFocusOnMouseClick={false}
            onClick={onNormalClick}
          />
        </div>
      </div>,
    );

    const region = screen.getByTestId("sidebar-region");
    const targetInput = screen.getByTestId("target-input");
    const mediaBtn = screen.getByRole("button", { name: "Media" });
    const focusInputBtn = screen.getByRole("button", { name: "Focus input" });
    const keepFocusBtn = screen.getByRole("button", { name: "Keep focus" });

    // Real pointer click (detail > 0) returns focus to the enclosing focus region.
    mediaBtn.focus();
    expect(document.activeElement).toBe(mediaBtn);
    clickWithDetail(mediaBtn, 1);
    expect(document.activeElement).toBe(region);
    expect(onNormalClick).toHaveBeenCalledTimes(1);

    // Keyboard activation (detail === 0) preserves focus on the row button.
    mediaBtn.focus();
    clickWithDetail(mediaBtn, 0);
    expect(document.activeElement).toBe(mediaBtn);

    // If onClick moves focus elsewhere, blurAfterMouseActivation must not steal it back.
    focusInputBtn.focus();
    clickWithDetail(focusInputBtn, 1);
    expect(document.activeElement).toBe(targetInput);

    // Opting out preserves focus on the row button after mouse click.
    keepFocusBtn.focus();
    clickWithDetail(keepFocusBtn, 1);
    expect(document.activeElement).toBe(keepFocusBtn);
  });

  it("omits blank ARIA and metadata attributes and forwards hidden", () => {
    render(
      <SidebarRow
        label="Quiet row"
        ariaLabel="   "
        aria-labelledby="  "
        aria-describedby=""
        shortcut="   "
        keyShortcuts="  "
        title="   "
        dot
        dotLabel="  "
        role="  "
        hidden
        data-testid="quiet-row"
      />,
    );

    const row = screen.getByTestId("quiet-row");
    expect(row.hidden).toBe(true);
    expect(row.hasAttribute("aria-label")).toBe(false);
    expect(row.hasAttribute("aria-labelledby")).toBe(false);
    expect(row.hasAttribute("aria-describedby")).toBe(false);
    expect(row.hasAttribute("aria-keyshortcuts")).toBe(false);
    expect(row.hasAttribute("title")).toBe(false);
    expect(row.hasAttribute("role")).toBe(false);
    expect(row.querySelector(".app-sidebar-row-shortcut")).toBeNull();
    expect(row.querySelector(".app-sidebar-row-sr-desc")).toBeNull();
  });
});

describe("SidebarRow stylesheet contract", () => {
  const controlsCss = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../styles/controls.css"),
    "utf8",
  );

  it("uses design tokens for radius, active surface, focus ring, and semantic tones", () => {
    const rowRule = controlsCss.match(/\.app-sidebar-row\s*\{[^}]*\}/)?.[0] ?? "";
    expect(rowRule).toContain("border-radius: var(--radius-control)");
    expect(rowRule).toContain("color: var(--foreground)");
    expect(rowRule).toContain("font-size: var(--font-size-label)");

    const activeRule =
      controlsCss.match(
        /\.app-sidebar-row\[data-active\],\s*button\.app-sidebar-row\[data-active\]:hover:not\(:disabled\)\s*\{[^}]*\}/,
      )?.[0] ?? "";
    expect(activeRule).toContain("background: var(--hover-neutral-strong)");
    expect(activeRule).toContain("color: var(--foreground)");

    const accentIconRule =
      controlsCss.match(/\.app-sidebar-row\s*>\s*\.app-sidebar-row-icon--accent\s*\{[^}]*\}/)?.[0] ??
      "";
    expect(accentIconRule).toContain("color: var(--ring)");

    const accentSubtitleRule =
      controlsCss.match(/\.app-sidebar-row-subtitle--accent\s*\{[^}]*\}/)?.[0] ?? "";
    expect(accentSubtitleRule).toContain("color: var(--brand-ink)");

    const dotRule =
      controlsCss.match(/\.app-sidebar-row\s*>\s*\.app-sidebar-row-dot\s*\{[^}]*\}/)?.[0] ?? "";
    expect(dotRule).toContain("border-radius: 50%");
    expect(dotRule).toContain("background: var(--agent-presence)");

    const focusRule =
      controlsCss.match(
        /button\.app-sidebar-row:focus-visible,\s*\.app-sidebar-row:focus-visible\s*\{[^}]*\}/,
      )?.[0] ?? "";
    expect(focusRule).toContain("box-shadow: var(--focus-ring)");
  });

  it("truncates label and subtitle safely, hides [hidden] rows, keeps collapsed copy accessible, and honors reduced motion", () => {
    const labelRule = controlsCss.match(/\.app-sidebar-row-label\s*\{[^}]*\}/)?.[0] ?? "";
    expect(labelRule).toContain("overflow: hidden");
    expect(labelRule).toContain("text-overflow: ellipsis");

    const subtitleRule = controlsCss.match(/\.app-sidebar-row-subtitle\s*\{[^}]*\}/)?.[0] ?? "";
    expect(subtitleRule).toContain("overflow: hidden");
    expect(subtitleRule).toContain("text-overflow: ellipsis");
    expect(subtitleRule).toContain("font-size: var(--font-size-caption)");

    expect(controlsCss).toMatch(/\.app-sidebar-row\[hidden\]\s*\{[^}]*display:\s*none/);

    // Collapsed mode must visually hide copy (never display:none) so the button keeps its accessible name.
    const collapsedCopyRule =
      controlsCss.match(
        /\.app-sidebar-row--collapsed\s*>\s*\.app-sidebar-row-copy\s*\{[^}]*\}/,
      )?.[0] ?? "";
    expect(collapsedCopyRule).toContain("clip-path: inset(50%)");
    expect(collapsedCopyRule).not.toContain("display: none");

    expect(controlsCss).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^}]*\.app-sidebar-row\s*>\s*\.app-sidebar-row-dot--pulse\s*\{[^}]*animation:\s*none/,
    );
  });
});
