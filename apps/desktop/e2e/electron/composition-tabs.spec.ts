import { expect, test, type Locator, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

import {
  invokeCmd,
  launchApp,
  newProject,
  tmpDir,
  waitForHook,
} from "./helpers/driver";

/**
 * The flow the whole feature exists for (ADR 0053): **edit inside a Group while
 * watching the film.** One pass through the real UI, end to end —
 *
 *   1. pre-compose a pair and double-click into it: a timeline tab of its own,
 *      beside the one it was entered from;
 *   2. lock the preview to the film, so the picture stops following the
 *      keyboard;
 *   3. scrub the Group's playhead and watch the FILM move — one moment, read in
 *      the Group's coordinates and drawn in the root's;
 *   4. a zoom of its own per tab;
 *   5. restart: both tabs, both zooms and the lock come back.
 *
 * The fixture is built through the same commands the UI issues. RED and GREEN inside the
 * Group, BLUE on the film above it: a sampled pixel then names WHICH
 * composition reached the screen, because blue exists only in the root. The
 * frame's own width says the same thing a second way — each composition draws
 * at its own size, and the Group's is deliberately not the root's.
 *
 * Every tab is addressed by the composition it names, never by a position in
 * the tab strip.
 */

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 };
/// The Group's own frame, deliberately not the root's: `w` on a sampled pixel
/// is the renderer's logical size, so it names the composition on screen.
const GROUP_W = 480;
const GROUP_H = 270;
/// Inside both frames, and inside the Group's texture where the root stages it
/// (480×270 centred in 640×360 covers x ∈ [80, 560)). One sample point for
/// every phase, so a phase can never be reading a different pixel.
const SAMPLE_X = 240;
const SAMPLE_Y = 135;

const RED = { r: 255, g: 0, b: 0, a: 255 };
const GREEN = { r: 0, g: 255, b: 0, a: 255 };
const BLUE = { r: 0, g: 0, b: 255, a: 255 };

/// The suite's spelling of the catalogue's `Mod` token (search-palette.spec.ts).
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const PROJECT_NAME = "e2e-composition-tabs";

/// Where the members sit before the pre-compose. The Group therefore lands at
/// 2 s on the film, which is what makes its anchor offset non-zero — a tab
/// reading root time as its own would agree with the projection at 0 and only
/// there.
const GROUP_START_US = 2_000_000;
const CUT_US = 1_000_000;

interface WireLayer {
  id: string;
  t_start_us: number;
  t_end_us: number;
  params: { kind: string; composition_id?: string; src_in_us?: number };
}
interface WireComposition {
  id: string;
  duration_us: number;
  tracks: Array<{ id: string; role?: string | null; layers: WireLayer[] }>;
}
interface Wire {
  root_id: string;
  compositions: Record<string, WireComposition>;
  media: Array<{ id: string }>;
}

const wire = (page: Page) => invokeCmd<Wire>(page, "project_summary", {});

const rootOf = (s: Wire): WireComposition => {
  const root = s.compositions[s.root_id];
  if (!root) throw new Error("summary carries no root composition");
  return root;
};

const groupIdsOf = (s: Wire): string[] =>
  Object.keys(s.compositions).filter((id) => id !== s.root_id);

const layersOf = (c: WireComposition): WireLayer[] =>
  c.tracks.flatMap((t) => t.layers);

const trackWithRole = (c: WireComposition, role: string): string => {
  const track = c.tracks.find((t) => t.role === role);
  if (!track) throw new Error(`the blank skeleton carries no ${role}`);
  return track.id;
};

// ── Tabs, addressed by the composition they name ────────────────────────────

/// The timeline zone while it shows `compositionId` — the focus region, which
/// carries the composition as its instance.
const timelinePanel = (page: Page, compositionId: string): Locator =>
  page.locator(
    `.editing-shell [data-focus-region="timeline"][data-focus-region-instance="${compositionId}"]`,
  );

/// One composition's pill tab.
const timelineDvTab = (page: Page, compositionId: string): Locator =>
  page.locator(
    `.editing-composition-tabs [role="tab"][data-value="${compositionId}"]`,
  );

/// Every open timeline tab, by composition id, sorted. The strip shows only
/// while a Group is open; the root alone is the zone's own composition.
const timelinePanelIds = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const tabs = [...document.querySelectorAll(".editing-composition-tab[data-composition-id]")]
      .map((e) => e.getAttribute("data-composition-id") ?? "");
    if (tabs.length > 0) return tabs.sort();
    const id = document
      .querySelector('.editing-shell [data-focus-region="timeline"]')
      ?.getAttribute("data-focus-region-instance");
    return id ? [id] : [];
  });

/// The composition the timeline zone shows.
const visibleTimelinePanelIds = (page: Page): Promise<string[]> =>
  page
    .locator('.editing-shell [data-focus-region="timeline"]')
    .evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-focus-region-instance") ?? "").sort(),
    );

test("a timeline anchor menu stays open while the pointer enters its submenu", async () => {
  const { app, page } = await launchApp();
  try {
    await newProject(page, {
      parentFolder: tmpDir("lmcut-anchor-menu-"),
      name: "anchor-menu-focus",
      canvas: CANVAS,
    });
    await expect(page.locator(".splash-screen")).toHaveCount(0, { timeout: 15_000 });
    const initial = await wire(page);
    const trackId = trackWithRole(rootOf(initial), "a-roll");
    await invokeCmd<string>(page, "add_color_layer", {
      trackId,
      tStartUs: 0,
      durationUs: CUT_US,
      color: RED,
      compositionId: initial.root_id,
    });
    await timelinePanel(page, initial.root_id)
      .locator('[data-testid="timeline-ruler"]')
      .click({ position: { x: 120, y: 10 } });
    await page.keyboard.press(`${MOD}+A`);
    await page.keyboard.press(`${MOD}+G`);
    await expect.poll(async () => groupIdsOf(await wire(page)).length).toBe(1);
    const groupId = groupIdsOf(await wire(page))[0]!;
    const secondPlacementId = await invokeCmd<string>(page, "add_group_layer", {
      sourceCompositionId: groupId,
      trackId,
      tStartUs: 2_000_000,
      compositionId: initial.root_id,
    });
    await waitForHook(page, "setOpenComposition");
    await page.evaluate((id) => (window as any).__lmcutTest.setOpenComposition(id), groupId);
    await expect(timelineDvTab(page, groupId)).toBeVisible();

    await timelineDvTab(page, groupId).click({ button: "right" });
    const trigger = page.locator(".app-submenu-trigger").filter({ hasText: /Switch instance/ });
    await expect(trigger).toBeVisible();
    const triggerBox = await trigger.boundingBox();
    if (!triggerBox) throw new Error("anchor menu trigger has no layout box");
    await page.mouse.move(triggerBox.x + triggerBox.width / 2, triggerBox.y + triggerBox.height / 2, { steps: 8 });
    await expect(trigger).toBeVisible();
    await expect(page.locator(".app-menu-list")).toHaveCount(2);
    const secondPlacement = page.locator(".app-menu-list").last().locator(".app-menu-item").nth(1);
    const placementBox = await secondPlacement.boundingBox();
    if (!placementBox) throw new Error("anchor menu placement has no layout box");
    await page.mouse.move(placementBox.x + placementBox.width / 2, placementBox.y + placementBox.height / 2, { steps: 12 });
    await expect(secondPlacement).toBeVisible();
    await secondPlacement.click();
    await expect(page.locator(".app-menu-list")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as any).__lmcutTest.getOpenComposition()?.crumbs.at(-1)?.layerId)).toBe(secondPlacementId);

    // Keyboard focus stays in the menu tree; Escape closes one level at a time
    // and returns focus to the tab that opened it.
    const tab = timelineDvTab(page, groupId);
    await tab.focus();
    await tab.click({ button: "right" });
    await expect(trigger).toBeVisible();
    // Popup mount/visibility precedes Base UI's queued initial focus. Send
    // navigation only once the menu owns the keyboard, as a user would.
    await expect(page.locator(".app-menu-list")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(".app-menu-list")).toHaveCount(2);
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.app-menu-list'))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.locator(".app-menu-list")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.locator(".app-menu-list")).toHaveCount(0);
    await expect(tab).toBeFocused();

    // The same menu opens from the keyboard on the focused tab.
    await page.keyboard.press("Shift+F10");
    await expect(trigger).toBeVisible();
    await expect(page.locator(".app-menu-list")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator(".app-menu-list")).toHaveCount(0);
    await expect(tab).toBeFocused();

    // A real outside press still dismisses the root menu.
    await tab.click({ button: "right" });
    await expect(trigger).toBeVisible();
    await timelinePanel(page, groupId)
      .locator('[data-testid="timeline-ruler"]')
      // The menu can overlap the ruler near its tab anchor. Use the far end
      // of the visible time axis so this is actually an outside press.
      .click({ position: { x: 600, y: 10 } });
    await expect(page.locator(".app-menu-list")).toHaveCount(0);
    await expect(timelinePanel(page, groupId)).toBeVisible();
  } finally {
    await app.close();
  }
});

/// Every timeline TAB, by the composition it names.
const timelineTabIds = timelinePanelIds;

// ── The preview ─────────────────────────────────────────────────────────────

interface Sample {
  r: number;
  g: number;
  b: number;
  a: number;
  w: number;
  h: number;
}

const sample = (page: Page): Promise<Sample> =>
  page.evaluate(
    (p) => (window as any).__lmcutTest.lmcutSampleComposite(p.x, p.y),
    { x: SAMPLE_X, y: SAMPLE_Y },
  );

const playheadUs = (page: Page): Promise<number> =>
  page.evaluate(() => (window as any).__lmcutTest.getPlayheadUs());

const openCompositionId = (page: Page): Promise<string | null> =>
  page.evaluate(
    () => (window as any).__lmcutTest.getOpenComposition()?.id ?? null,
  );

/// Which layer painted the sampled pixel. Dominance rather than equality: the
/// sample rides the renderer's own 8-bit round trip, and what is under test is
/// WHICH composition reached the screen, not the channel arithmetic.
function primaryOf(px: Sample): string {
  if (px.a < 200) return "clear";
  if (px.r > 200 && px.g < 80 && px.b < 80) return "red";
  if (px.g > 200 && px.r < 80 && px.b < 80) return "green";
  if (px.b > 200 && px.r < 80 && px.g < 80) return "blue";
  return "other";
}

/// What the editor is showing, as one comparable line: the film's moment in
/// ROOT time, the colour at the centre of the frame, and the frame's own width
/// — which names the composition, since each draws at its own size.
async function previewState(page: Page): Promise<string> {
  const rootUs = await playheadUs(page);
  try {
    const px = await sample(page);
    return `${rootUs} ${primaryOf(px)} ${px.w}`;
  } catch {
    // The read-back hook is installed at boot but only answers once
    // `PixiPreview` has registered its bridge. Reported as a state rather than
    // raised, so the poll around this keeps waiting instead of failing on the
    // first round.
    return `${rootUs} no-preview 0`;
  }
}

/// Re-issue `gesture` on every poll round rather than firing it once and then
/// waiting for the picture to catch up. Every seek here reaches the canvas
/// through the playback store's transport, which `PixiPreview` registers only
/// after its async `Application` init — and a seek against an unregistered
/// transport is a SILENT no-op, so the store moves and the canvas does not.
/// Retrying IS the readiness wait, and it also covers the gap around a
/// re-registration. Every gesture below is idempotent, so a repeat costs
/// nothing.
async function settleOn(
  page: Page,
  gesture: () => Promise<void>,
  expected: string,
): Promise<void> {
  await expect
    .poll(
      async () => {
        await gesture();
        return previewState(page);
      },
      { timeout: 30_000 },
    )
    .toBe(expected);
}

// ── view.json, read off disk ────────────────────────────────────────────────

interface TabView {
  composition_id: string;
  px_per_sec: number;
}
interface ViewDoc {
  composition_tabs: TabView[];
  active_composition_id: string | null;
  preview_render_target_id: string | null;
}

/// The project's own `view.json`. Null until the first debounced write lands,
/// which is what every read below polls through.
function readViewDoc(workspaceDir: string): ViewDoc | null {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(workspaceDir, "view.json"), "utf8"),
    ) as ViewDoc;
  } catch {
    return null;
  }
}

/// The zoom `view.json` remembers for one tab, or null when it has no entry.
function tabZoom(doc: ViewDoc | null, compositionId: string): number | null {
  return (
    doc?.composition_tabs.find((t) => t.composition_id === compositionId)
      ?.px_per_sec ?? null
  );
}

/// The width of one tab's ruler, which is `max(content, viewport) + padding`
/// — content-bound, and so a direct read of the zoom, once the zoom is high
/// enough that ten seconds of lattice outruns any viewport.
async function rulerWidthPx(page: Page, compositionId: string): Promise<number> {
  const box = await timelinePanel(page, compositionId)
    .locator('[data-testid="timeline-ruler"]')
    .boundingBox();
  if (!box) throw new Error(`timeline ${compositionId} has no ruler box`);
  return box.width;
}

/// A ruler this wide can only be a zoomed-in tab: the timeline always draws
/// at least `MIN_TIMELINE_SECONDS` (10) of lattice, so the ceiling zoom of
/// 2000 px/s puts 20 000 px of ruler on screen where the default 80 px/s puts
/// 800 plus padding.
const ZOOMED_RULER_PX = 15_000;

test.describe("many compositions, one moment", () => {
  test("a Group's timeline and the film's are one moment, across a restart", async () => {
    test.setTimeout(300_000);
    // Both launches share one userData dir: the recents list that reopens the
    // project lives there.
    const userDataDir = tmpDir("lmcut-e2e-tabs-data-");
    const parent = tmpDir("lmcut-e2e-tabs-");
    const workspaceDir = path.join(parent, PROJECT_NAME);

    let rootId = "";
    let groupId = "";
    let groupZoomPxPerSec = 0;
    let rootZoomPxPerSec = 0;

    const first = await launchApp({ userDataDir });
    try {
      const page = first.page;
      await newProject(page, {
        parentFolder: parent,
        name: PROJECT_NAME,
        canvas: CANVAS,
      });
      // REQUIRED before any pointer gesture: the launch splash is a full-window
      // overlay that outlives the first timeline render.
      await expect(page.locator(".splash-screen")).toHaveCount(0, { timeout: 15_000 });
      await waitForHook(page, "lmcutSampleComposite");
      await waitForHook(page, "getPlayheadUs");
      await waitForHook(page, "getOpenComposition");

      const s0 = await wire(page);
      rootId = s0.root_id;
      const aRoll = trackWithRole(rootOf(s0), "a-roll");
      const bRoll = trackWithRole(rootOf(s0), "b-roll");

      // ── The pair: RED then GREEN, on the A roll where they are visible ───
      // Named lanes rather than the default overlay placement: an unnamed
      // Color layer lands on a role-less transient lane, which A/B Roll leaves
      // collapsed — and Select All reaches only the lanes that are drawn.
      const redId = await invokeCmd<string>(page, "add_color_layer", {
        trackId: aRoll,
        tStartUs: GROUP_START_US,
        durationUs: CUT_US,
        color: RED,
        width: CANVAS.width,
        height: CANVAS.height,
        compositionId: rootId,
      });
      await invokeCmd<string>(page, "add_color_layer", {
        trackId: aRoll,
        tStartUs: GROUP_START_US + CUT_US,
        durationUs: CUT_US,
        color: GREEN,
        width: CANVAS.width,
        height: CANVAS.height,
        compositionId: rootId,
      });
      await expect
        .poll(async () => layersOf(rootOf(await wire(page))).length)
        .toBe(2);

      // ── Ctrl+G: one Group clip replaces the pair ─────────────────────────
      // The ruler press lands focus on the timeline, which both timeline-scoped
      // chords need; Select All then takes the two lanes it draws.
      await timelinePanel(page, rootId)
        .locator('[data-testid="timeline-ruler"]')
        .click({ position: { x: 120, y: 10 } });
      await page.keyboard.press(`${MOD}+A`);
      await page.keyboard.press(`${MOD}+G`);
      await expect.poll(async () => groupIdsOf(await wire(page)).length).toBe(1);

      const s1 = await wire(page);
      groupId = groupIdsOf(s1)[0]!;
      // One clip replaced two: the pair moved inside.
      expect(layersOf(rootOf(s1))).toHaveLength(1);
      const groupLayer = layersOf(rootOf(s1))[0]!;
      expect(groupLayer.params.kind).toBe("CompositionRef");
      expect(groupLayer.params.composition_id).toBe(groupId);
      // Pre-compose re-bases its members to the selection's start, so the
      // Group's own timeline is RED [0, 1 s) then GREEN [1 s, 2 s) and its clip
      // spans [2 s, 4 s) on the film with `src_in = 0`. The anchor's offset is
      // therefore exactly the clip's start.
      expect(groupLayer.t_start_us).toBe(GROUP_START_US);
      expect(groupLayer.t_end_us).toBe(GROUP_START_US + 2 * CUT_US);
      expect(groupLayer.params.src_in_us).toBe(0);
      expect(s1.compositions[groupId]!.duration_us).toBe(2 * CUT_US);
      expect(layersOf(s1.compositions[groupId]!).map((l) => l.id)).toContain(redId);

      // ── BLUE on the film, over the Group's second half ───────────────────
      // The B roll draws above the A roll (a later track composites on top), so
      // this covers the Group's picture — and it exists ONLY in the root, which
      // is what makes a blue pixel proof of which composition was rendered.
      await invokeCmd<string>(page, "add_color_layer", {
        trackId: bRoll,
        tStartUs: GROUP_START_US + CUT_US,
        durationUs: CUT_US,
        color: BLUE,
        width: CANVAS.width,
        height: CANVAS.height,
        compositionId: rootId,
      });
      // A frame of its own for the Group, so the frame width names it.
      await invokeCmd(page, "set_composition", {
        compositionId: groupId,
        patch: { width: GROUP_W, height: GROUP_H },
      });

      const s2 = await wire(page);
      // Autofit: the film runs to the last thing on it, which both the Group
      // clip and BLUE end at.
      expect(rootOf(s2).duration_us).toBe(GROUP_START_US + 2 * CUT_US);
      // 4 s at 30 fps is 120 frames, so the playhead's last parking anchor is
      // frame 119 — round(119 × 1e6 / 30) µs. Every End below lands here.
      const LAST_FRAME_US = 3_966_667;

      // ── Park the film on its last frame, then enter the Group ────────────
      const pressEnd = async () => {
        await page.keyboard.press("End");
      };
      await settleOn(page, pressEnd, `${LAST_FRAME_US} blue ${CANVAS.width}`);

      const groupClip = timelinePanel(page, rootId).locator(
        `.timeline-layer[data-layer-id="${groupLayer.id}"]`,
      );
      await expect(groupClip).toBeVisible();
      const clipBox = await groupClip.boundingBox();
      if (!clipBox) throw new Error("the Group clip has no layout box");
      await page.mouse.dblclick(
        clipBox.x + clipBox.width / 2,
        clipBox.y + clipBox.height / 2,
      );

      // A tab of its own, beside the one it was entered from — the root's is
      // not replaced.
      await expect.poll(() => openCompositionId(page)).toBe(groupId);
      await expect.poll(() => timelinePanelIds(page)).toEqual([rootId, groupId].sort());
      await expect.poll(() => visibleTimelinePanelIds(page)).toEqual([groupId]);

      // The moment did not move, and the preview follows the keyboard: the same
      // 3_966_667 is the Group's own 1_966_667 (3_966_667 − 2_000_000, re-snapped
      // to frame 59), which is inside GREEN [1 s, 2 s). Its frame is its own.
      // End is idempotent here — inside the Group it asks for local 2 s, which
      // is the film's 4 s and clamps to the same last frame — so it doubles as
      // the re-seek `settleOn` needs.
      await settleOn(page, pressEnd, `${LAST_FRAME_US} green ${GROUP_W}`);
      expect((await sample(page)).h).toBe(GROUP_H);

      // ── Lock the preview to the film ─────────────────────────────────────
      // Same moment, same keyboard target — only the picture changes, and it
      // changes to one the Group cannot draw: nothing inside it is blue.
      await page.locator(".preview-target-select").click();
      await page.locator(".app-menu-item").filter({ hasText: /^Timeline$/ }).click();
      await expect(page.locator(".preview-target-select")).toContainText("Timeline");
      await settleOn(page, pressEnd, `${LAST_FRAME_US} blue ${CANVAS.width}`);
      // The keyboard is still inside the Group. That is the whole point.
      expect(await openCompositionId(page)).toBe(groupId);

      // ── Scrub the Group's playhead; the FILM moves ───────────────────────
      // A press 60 px into the Group's own lane is 0.75 s on ITS axis at the
      // default 80 px/s — and 2.75 s on the film's, because the anchor puts the
      // Group's zero at 2 s. A tab reading root time as its own would have
      // produced 0.75 s, which is not in the window at all.
      const groupRuler = timelinePanel(page, groupId).locator(
        '[data-testid="timeline-ruler"]',
      );
      const groupCanvas = timelinePanel(page, groupId).locator(
        '[data-testid="timeline-canvas"]',
      );
      const rulerBox = await groupRuler.boundingBox();
      const canvasBox = await groupCanvas.boundingBox();
      if (!rulerBox || !canvasBox) throw new Error("the Group's timeline has no layout box");
      // The ruler and the lane are siblings in one scroll body, so a press at
      // the lane's own origin is what the scrub measures from.
      expect(Math.abs(rulerBox.x - canvasBox.x)).toBeLessThan(2);
      const scrubGroupRuler = async () => {
        await page.mouse.click(canvasBox.x + 60, rulerBox.y + rulerBox.height / 2);
      };
      await scrubGroupRuler();

      const scrubbedUs = await playheadUs(page);
      expect(scrubbedUs).toBeGreaterThan(GROUP_START_US);
      expect(scrubbedUs).toBeLessThan(GROUP_START_US + CUT_US);
      // Still the film's picture: RED shows through, because BLUE has not
      // started yet at 2.75 s. The same pixel resolves to the same time, so the
      // press is safe to repeat while the transport comes up.
      await settleOn(page, scrubGroupRuler, `${scrubbedUs} red ${CANVAS.width}`);

      // Home and End on the Group's clock, projected up: its 0 is the film's
      // 2 s, and its 2 s is the film's 4 s, which clamps to the film's own last
      // frame.
      await settleOn(page, async () => {
        await page.keyboard.press("Home");
      }, `${GROUP_START_US} red ${CANVAS.width}`);
      await settleOn(page, pressEnd, `${LAST_FRAME_US} blue ${CANVAS.width}`);

      // ── A zoom of its own per tab ────────────────────────────────────────
      // Ctrl+wheel is the per-tab gesture: it is a DOM event on one timeline,
      // where the keyboard zoom is an app action. One deep tick parks the Group
      // on the 2000 px/s ceiling and leaves the film's tab at the default.
      const zoomBox = await groupRuler.boundingBox();
      if (!zoomBox) throw new Error("the Group's ruler has no layout box");
      await page.keyboard.down("Control");
      await page.mouse.move(
        zoomBox.x + Math.min(60, zoomBox.width / 2),
        zoomBox.y + zoomBox.height / 2,
      );
      await page.mouse.wheel(0, -3600);
      await page.keyboard.up("Control");

      await expect
        .poll(() => rulerWidthPx(page, groupId), { timeout: 15_000 })
        .toBeGreaterThan(ZOOMED_RULER_PX);
      // The film's tab takes the keyboard back, at its own zoom.
      await timelineDvTab(page, rootId).click();
      await expect.poll(() => openCompositionId(page)).toBe(rootId);
      expect(await rulerWidthPx(page, rootId)).toBeLessThan(ZOOMED_RULER_PX);

      // ── What `view.json` was left holding ────────────────────────────────
      await expect
        .poll(() => tabZoom(readViewDoc(workspaceDir), groupId), { timeout: 15_000 })
        .toBeGreaterThan(ZOOMED_RULER_PX / 10);
      await expect
        .poll(() => readViewDoc(workspaceDir)?.preview_render_target_id, {
          timeout: 15_000,
        })
        .toBe(rootId);
      // The preview was locked to the film before the tab click, so the wait
      // above can pass on a write from before it: wait for the switch itself.
      await expect
        .poll(() => readViewDoc(workspaceDir)?.active_composition_id, { timeout: 15_000 })
        .toBe(rootId);
      const doc = readViewDoc(workspaceDir);
      expect(doc?.composition_tabs.map((t) => t.composition_id).sort()).toEqual(
        [rootId, groupId].sort(),
      );
      expect(doc?.active_composition_id).toBe(rootId);
      groupZoomPxPerSec = tabZoom(doc, groupId)!;
      rootZoomPxPerSec = tabZoom(doc, rootId)!;
      expect(groupZoomPxPerSec).not.toBe(rootZoomPxPerSec);
    } finally {
      await first.app.close();
    }

    // ── Restart: the tabs, their zooms and the lock come back ──────────────
    // What the project's own `view.json` records is what comes back.
    const second = await launchApp({ userDataDir });
    try {
      const page = second.page;
      // The project this session just made is the newest row, and the row is
      // how a user reopens it.
      await page.locator(".startup-recent-item").first().click({ timeout: 30_000 });
      await expect(page.locator(".splash-screen")).toHaveCount(0, { timeout: 30_000 });
      await waitForHook(page, "getOpenComposition");

      await expect
        .poll(() => timelinePanelIds(page), { timeout: 30_000 })
        .toEqual([rootId, groupId].sort());
      await expect.poll(() => timelineTabIds(page)).toEqual([rootId, groupId].sort());
      // The lock survived, and it is shown as the composition it names rather
      // than as "follow focus".
      await expect(page.locator(".preview-target-select")).toContainText("Timeline");
      await expect.poll(() => openCompositionId(page)).toBe(rootId);

      // Each tab is activated before it is measured: the zone draws one
      // composition at a time.
      await timelineDvTab(page, rootId).click();
      await expect.poll(() => visibleTimelinePanelIds(page)).toEqual([rootId]);
      expect(await rulerWidthPx(page, rootId)).toBeLessThan(ZOOMED_RULER_PX);

      // The Group's came back at the ceiling it was left on. A tab that had
      // failed to restore would have mounted at the default — and then written
      // THAT back, which is what makes the document read below a live reading
      // rather than a file that merely survived.
      await timelineDvTab(page, groupId).click();
      await expect.poll(() => visibleTimelinePanelIds(page)).toEqual([groupId]);
      await expect
        .poll(() => rulerWidthPx(page, groupId), { timeout: 15_000 })
        .toBeGreaterThan(ZOOMED_RULER_PX);

      // The tab activation above republished the intent, so the document has
      // been rewritten from the live tabs since the restart — these are the
      // zooms the restored Panels are actually running at, not leftovers.
      await expect
        .poll(() => tabZoom(readViewDoc(workspaceDir), groupId), { timeout: 15_000 })
        .toBe(groupZoomPxPerSec);
      expect(tabZoom(readViewDoc(workspaceDir), rootId)).toBe(rootZoomPxPerSec);
    } finally {
      await second.app.close();
    }
  });
});
