import { describe, expect, it } from "vitest";
import { isMac } from "@/platform";
import { ariaKeyShortcut } from "./match";

describe("ariaKeyShortcut", () => {
  it("resolves Mod to Meta on macOS and Control on Windows/Linux", () => {
    expect(ariaKeyShortcut("Mod+1", true)).toBe("Meta+1");
    expect(ariaKeyShortcut("Mod+1", false)).toBe("Control+1");

    expect(ariaKeyShortcut("Mod+Shift+B", true)).toBe("Shift+Meta+B");
    expect(ariaKeyShortcut("Mod+Shift+B", false)).toBe("Control+Shift+B");

    expect(ariaKeyShortcut("Mod+K", true)).toBe("Meta+K");
    expect(ariaKeyShortcut("Mod+K", false)).toBe("Control+K");
  });

  it("formats explicit modifiers, Space, named keys and punctuation", () => {
    expect(ariaKeyShortcut("Space", true)).toBe("Space");
    expect(ariaKeyShortcut("Space", false)).toBe("Space");
    expect(ariaKeyShortcut("Mod+Space", true)).toBe("Meta+Space");
    expect(ariaKeyShortcut("Mod+Space", false)).toBe("Control+Space");

    expect(ariaKeyShortcut("Ctrl+Shift+Period", true)).toBe("Control+Shift+.");
    expect(ariaKeyShortcut("Ctrl+Shift+Comma", false)).toBe("Control+Shift+,");
    expect(ariaKeyShortcut("Backquote", false)).toBe("`");
    expect(ariaKeyShortcut("Alt+ArrowLeft", true)).toBe("Alt+ArrowLeft");
    expect(ariaKeyShortcut("Cmd+Alt+s", false)).toBe("Alt+Meta+S");
  });

  it("returns undefined for empty or unparseable binding specs", () => {
    expect(ariaKeyShortcut("", true)).toBeUndefined();
    expect(ariaKeyShortcut("   ", false)).toBeUndefined();
    expect(ariaKeyShortcut("+++", true)).toBeUndefined();
    expect(ariaKeyShortcut("Unknown+K", false)).toBeUndefined();
  });

  it("defaults the platform flag to the host isMac value", () => {
    expect(ariaKeyShortcut("Mod+E")).toBe(isMac ? "Meta+E" : "Control+E");
  });
});
