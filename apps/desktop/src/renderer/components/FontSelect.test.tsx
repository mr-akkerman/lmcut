// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FontSelect } from "./FontSelect";
import { DEFAULT_CAPTION_FONT_FAMILY } from "../../shared/fonts";
const { getFamilies } = vi.hoisted(() => ({ getFamilies: vi.fn() }));
(window as unknown as { PointerEvent: unknown }).PointerEvent = window.MouseEvent;
vi.mock("./fontFamilies", () => ({ getSystemFontFamilies: getFamilies }));
const { loadLibrary } = vi.hoisted(() => ({ loadLibrary: vi.fn(async () => {}) }));
const { loadedFamilies } = vi.hoisted(() => ({ loadedFamilies: [] as string[] }));
vi.mock("../render/fonts/registry", () => ({
  loadLibraryFontsIntoDocument: loadLibrary,
  loadLibraryFamilyIntoDocument: (value: string) => { loadedFamilies.push(value); return Promise.resolve(); },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(() => { cleanup(); vi.resetAllMocks(); loadedFamilies.length = 0; });

describe("FontSelect", () => {
  it("starts a search with a letter typed on the closed field", async () => {
    getFamilies.mockResolvedValue([]);
    loadLibrary.mockResolvedValue(undefined);
    const onValueChange = vi.fn();
    render(<FontSelect value={DEFAULT_CAPTION_FONT_FAMILY} onValueChange={onValueChange} ariaLabel="Font" />);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    // Open and close once, so the list's labels are known to Base UI's own
    // closed-trigger typeahead, which would commit a match on the keystroke.
    fireEvent.click(screen.getByRole("combobox"));
    await screen.findByRole("option", { name: "Lobster" });
    fireEvent.keyDown(screen.getByPlaceholderText("fonts.search"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByPlaceholderText("fonts.search")).toBeNull());
    // Base UI learns the closed list's labels on a zero-delay timer after
    // closing; run it rather than wait for it.
    vi.useFakeTimers();
    act(() => { vi.runOnlyPendingTimers(); });
    vi.useRealTimers();
    screen.getByRole("combobox").focus();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "L" });
    const search = await screen.findByPlaceholderText("fonts.search");
    expect((search as HTMLInputElement).value).toBe("L");
    expect(await screen.findByRole("option", { name: "Lobster" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Montserrat" })).toBeNull();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("loads the current value's face for the closed field, before the list is opened", async () => {
    getFamilies.mockResolvedValue([]);
    render(<FontSelect value="Lobster" onValueChange={vi.fn()} ariaLabel="Font" />);
    await waitFor(() => expect(loadedFamilies).toEqual(["Lobster"]));
    expect(loadLibrary).not.toHaveBeenCalled();
  });

  it("preserves an unavailable current family while installed names load", async () => {
    let resolve!: (names: string[]) => void;
    getFamilies.mockReturnValue(new Promise<string[]>((done) => { resolve = done; }));
    const onValueChange = vi.fn();
    render(<FontSelect value="Missing Family" onValueChange={onValueChange} ariaLabel="Font" />);
    expect(screen.getByRole("combobox").textContent).toContain("Missing Family");
    resolve(["Example Sans", "Liberation Sans"]);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    fireEvent.click(screen.getByRole("combobox"));
    await screen.findByRole("option", { name: "Example Sans" });
    expect(screen.getAllByRole("option", { name: "Liberation Sans" })).toHaveLength(1);
    await userEvent.click(screen.getByRole("option", { name: "Example Sans" }));
    expect(onValueChange).toHaveBeenCalledWith("Example Sans");
  });

  it("labels the bundled chain and supports clearing a settings preference", async () => {
    getFamilies.mockResolvedValue([]);
    const onValueChange = vi.fn();
    const { rerender } = render(<FontSelect value={DEFAULT_CAPTION_FONT_FAMILY} onValueChange={onValueChange} ariaLabel="Font" />);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.getByRole("combobox").textContent).toContain("fonts.app_default");
    rerender(<FontSelect value="Liberation Sans" defaultValue="" onValueChange={onValueChange} ariaLabel="Font" />);
    fireEvent.click(screen.getByRole("combobox"));
    await userEvent.click(await screen.findByRole("option", { name: "fonts.app_default" }));
    expect(onValueChange).toHaveBeenCalledWith("");
  });

  it("keeps bundled choices available on failure and retries", async () => {
    getFamilies.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(["Recovered Sans"]);
    render(<FontSelect value={DEFAULT_CAPTION_FONT_FAMILY} onValueChange={vi.fn()} ariaLabel="Font" />);
    await screen.findByRole("alert");
    expect(screen.getByRole("combobox").hasAttribute("disabled")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "fonts.retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(getFamilies).toHaveBeenCalledTimes(2);
  });

  it("groups the font library by category and sets every row in its own face", async () => {
    getFamilies.mockResolvedValue(["Example Sans"]);
    render(<FontSelect value={DEFAULT_CAPTION_FONT_FAMILY} onValueChange={vi.fn()} ariaLabel="Font" />);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    fireEvent.click(screen.getByRole("combobox"));
    const lobster = await screen.findByRole("option", { name: "Lobster" });
    for (const g of ["fonts.group_default", "fonts.group_sans", "fonts.group_display", "fonts.group_handwriting", "fonts.group_serif", "fonts.group_mono", "fonts.group_installed"]) {
      expect(screen.getByText(g)).toBeTruthy();
    }
    expect((lobster.querySelector(".app-menu-item-label") as HTMLElement).style.fontFamily).toContain("Lobster");
    // Opening loads the library's faces, so those rows can show themselves.
    expect(loadLibrary).toHaveBeenCalled();
  });

  it("narrows the list to what the search names", async () => {
    getFamilies.mockResolvedValue(["Example Sans"]);
    const onValueChange = vi.fn();
    render(<FontSelect value={DEFAULT_CAPTION_FONT_FAMILY} onValueChange={onValueChange} ariaLabel="Font" />);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    fireEvent.click(screen.getByRole("combobox"));
    await userEvent.type(await screen.findByPlaceholderText("fonts.search"), "mont");
    await waitFor(() => expect(screen.queryByRole("option", { name: "Lobster" })).toBeNull());
    await userEvent.click(screen.getByRole("option", { name: "Montserrat" }));
    expect(onValueChange).toHaveBeenCalledWith("Montserrat");
  });

  it("keeps a value spelled unlike any row selectable in its own spelling", async () => {
    getFamilies.mockResolvedValue([]);
    render(<FontSelect value="montserrat" onValueChange={vi.fn()} ariaLabel="Font" />);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    fireEvent.click(screen.getByRole("combobox"));
    const own = await screen.findByRole("option", { name: "montserrat" });
    expect(own.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("fonts.group_current")).toBeTruthy();
  });

  it("lists the project's own fonts in their own group, ahead of the library", async () => {
    getFamilies.mockResolvedValue([]);
    const { useProjectStore } = await import("../state/projectStore");
    const prior = useProjectStore.getState().summary;
    useProjectStore.setState({ summary: { ...(prior ?? {}), media: [{ id: "m1", kind: "Font", available: true, font: { family: "Lobster", weight: [400, 400], italic: false } }] } as never });
    try {
      render(<FontSelect value={DEFAULT_CAPTION_FONT_FAMILY} onValueChange={vi.fn()} ariaLabel="Font" />);
      await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
      fireEvent.click(screen.getByRole("combobox"));
      const group = (await screen.findByText("fonts.group_project")).closest("[role=group]") as HTMLElement;
      // The project's file shadows the library family of its name: one row, here.
      expect(group.textContent).toContain("Lobster");
      expect(screen.getAllByRole("option", { name: "Lobster" })).toHaveLength(1);
    } finally {
      useProjectStore.setState({ summary: prior });
    }
  });
});
