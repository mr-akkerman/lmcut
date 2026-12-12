// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  bumpPreviewLayoutEpoch,
  observeClientRect,
  onPreviewLayoutEpoch,
} from "./layoutRectCache";

let el: HTMLDivElement;

beforeEach(() => {
  el = document.createElement("div");
  document.body.append(el);
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("onPreviewLayoutEpoch", () => {
  it("runs host-fit sync before invalidating cached rects so readers see the settled box", () => {
    let box = { left: 100, top: 0, width: 640, height: 360 } as DOMRect;
    el.getBoundingClientRect = vi.fn(() => box);
    const cache = observeClientRect(el);
    expect(cache.rect().left).toBe(100);

    const order: string[] = [];
    const unsubscribe = onPreviewLayoutEpoch(() => {
      order.push("sync");
      // Simulates `applyPreviewFit` updating canvas geometry and bumping the epoch.
      box = { left: 20, top: 0, width: 480, height: 270 } as DOMRect;
      bumpPreviewLayoutEpoch();
    });

    try {
      bumpPreviewLayoutEpoch();
      order.push(`read:${cache.rect().left}`);
      expect(order).toEqual(["sync", "read:20"]);
      expect(cache.rect().width).toBe(480);
    } finally {
      unsubscribe();
      cache.dispose();
    }
  });

  it("ignores re-entrant sync passes and stops notifying once unsubscribed", () => {
    const sync = vi.fn(() => {
      bumpPreviewLayoutEpoch();
    });
    const unsubscribe = onPreviewLayoutEpoch(sync);
    bumpPreviewLayoutEpoch();
    expect(sync).toHaveBeenCalledTimes(1);

    unsubscribe();
    unsubscribe();
    bumpPreviewLayoutEpoch();
    expect(sync).toHaveBeenCalledTimes(1);
  });
});
