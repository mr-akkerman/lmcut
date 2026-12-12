// @vitest-environment jsdom
// SidebarRow ref stability, dataAttributes filtering and compact control radii.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { SidebarRow, type SidebarRowDataAttributes } from "./SidebarRow";

const here = dirname(fileURLToPath(import.meta.url));

afterEach(cleanup);

function verifyRejectedReservedDataAttributes() {
  return (
    <>
      {/* @ts-expect-error reserved state attribute must be set via `active`, not `dataAttributes`. */}
      <SidebarRow label="Bad active" dataAttributes={{ "data-active": "" }} />
      {/* @ts-expect-error reserved attribute must be set via `data-testid`, not `dataAttributes`. */}
      <SidebarRow label="Bad testid" dataAttributes={{ "data-testid": "nope" }} />
      {/* @ts-expect-error reserved state attribute must be set via `muted`, not `dataAttributes`. */}
      <SidebarRow label="Bad muted" dataAttributes={{ "data-muted": "" }} />
      {/* @ts-expect-error reserved state attribute must be set via `collapsed`, not `dataAttributes`. */}
      <SidebarRow label="Bad collapsed" dataAttributes={{ "data-collapsed": "" }} />
      {/* @ts-expect-error reserved state attribute must be set via `disabled`, not `dataAttributes`. */}
      <SidebarRow label="Bad disabled" dataAttributes={{ "data-disabled": "" }} />
    </>
  );
}

describe("SidebarRow ref forwarding without redundant detach/attach", () => {
  it("keeps the button ref stable when `as` toggles between undefined and 'button' and populates HTMLElement refs", () => {
    const observed: Array<HTMLButtonElement | null> = [];
    const trackingRef = {
      _current: null as HTMLButtonElement | null,
      get current(): HTMLButtonElement | null {
        return this._current;
      },
      set current(value: HTMLButtonElement | null) {
        this._current = value;
        observed.push(value);
      },
    };
    const genericRef = createRef<HTMLElement>();

    const { rerender } = render(
      <>
        <SidebarRow ref={trackingRef} label="Tracked button" />
        <SidebarRow as="button" ref={genericRef} label="Generic button" />
      </>,
    );

    const trackedBtn = screen.getByRole("button", { name: "Tracked button" });
    const genericBtn = screen.getByRole("button", { name: "Generic button" });
    expect(trackingRef.current).toBe(trackedBtn);
    expect(genericRef.current).toBe(genericBtn);
    expect(observed).toEqual([trackedBtn]);

    // Switching between implicit and explicit `as="button"` keeps the same ref
    // object passed directly to `<button>`, avoiding a spurious null -> el cycle.
    rerender(
      <>
        <SidebarRow as="button" ref={trackingRef} label="Tracked button" />
        <SidebarRow as="button" ref={genericRef} label="Generic button" />
      </>,
    );
    expect(trackingRef.current).toBe(trackedBtn);
    expect(observed).toEqual([trackedBtn]);
  });
});

describe("SidebarRow dataAttributes filtering", () => {
  it("forwards custom data-* attributes and strips reserved state keys and non-data keys at runtime", () => {
    const hostile = {
      "data-drawer-tab": "media",
      "data-custom-empty": undefined,
      "data-testid": "spoofed-id",
      "data-active": "",
      "data-muted": "",
      "data-collapsed": "",
      "data-disabled": "",
      "aria-label": "Spoofed name",
      role: "alert",
    } as unknown as SidebarRowDataAttributes;

    render(
      <>
        <SidebarRow label="Button row" dataAttributes={hostile} />
        <SidebarRow as="div" label="Static row" dataAttributes={hostile} />
      </>,
    );

    const button = screen.getByRole("button", { name: "Button row" });
    expect(button.getAttribute("data-drawer-tab")).toBe("media");
    expect(button.hasAttribute("data-custom-empty")).toBe(false);
    expect(button.hasAttribute("data-testid")).toBe(false);
    expect(button.hasAttribute("data-active")).toBe(false);
    expect(button.hasAttribute("data-muted")).toBe(false);
    expect(button.hasAttribute("data-collapsed")).toBe(false);
    expect(button.hasAttribute("data-disabled")).toBe(false);
    expect(button.hasAttribute("aria-label")).toBe(false);
    expect(button.hasAttribute("role")).toBe(false);

    const staticRow = screen.getByText("Static row").closest(".app-sidebar-row");
    expect(staticRow).not.toBeNull();
    expect(staticRow?.getAttribute("data-drawer-tab")).toBe("media");
    expect(staticRow?.hasAttribute("data-testid")).toBe(false);
    expect(staticRow?.hasAttribute("data-active")).toBe(false);
    expect(staticRow?.hasAttribute("data-muted")).toBe(false);
    expect(staticRow?.hasAttribute("data-collapsed")).toBe(false);
    expect(staticRow?.hasAttribute("data-disabled")).toBe(false);
    expect(staticRow?.hasAttribute("role")).toBe(false);

    expect(typeof verifyRejectedReservedDataAttributes).toBe("function");
  });
});

describe("Compact 16-18px control radii", () => {
  it("uses half of --radius-control on .app-input-clear and .brief-marks-here-item", () => {
    const controlsCss = readFileSync(
      resolve(here, "../styles/controls.css"),
      "utf8",
    );
    const shellCss = readFileSync(
      resolve(here, "../styles/shell.css"),
      "utf8",
    );

    const inputClearRule =
      controlsCss.match(/\.app-input-clear\s*\{[^}]*\}/)?.[0] ?? "";
    expect(inputClearRule).toContain("border-radius: calc(var(--radius-control) / 2)");

    const briefHereRule =
      shellCss.match(/\.brief-marks-here-item\s*\{[^}]*\}/)?.[0] ?? "";
    expect(briefHereRule).toContain("border-radius: calc(var(--radius-control) / 2)");
  });
});
