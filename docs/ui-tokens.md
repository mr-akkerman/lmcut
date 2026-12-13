# UI design tokens

The palette lives in `apps/desktop/src/renderer/app.css` (`.dark` block): shadcn
roles plus a dark-NLE semantic layer. Feature CSS consumes roles as `var(--*)`,
never raw hex. Sizing lives in `src/renderer/styles/layout-theme.css`. If a value
here drifts from those files, the files win — fix the doc in the same commit.
Governance (Base UI, cascade contract, dark-only):
[ADR 0018](adr/0018-ui-widgets-on-base-ui-with-tailwind-tokens.md). The light
values in `:root` are inert tooling scaffolding; never consume them.

## Surfaces

| Token | Value | Use |
|---|---|---|
| `--background` | `#0b0d10` | App workspace. |
| `--card` | `#131416` | Panels, cards. |
| `--popover` | `#1c1d20` | Floating overlays. |
| `--surface-sunken` | `#060708` | Recessed wells: thumbnail slots, code wells, inset editors. |
| `--surface-raised` | `#1a1b1e` | Rows/cards lifted above a panel; hover rests. |
| `--track-lane` | `#111214` | Timeline lane, one step above `--background` so row seams read. |
| `--border-soft` / `--border` | `#23252a` / `#33363c` | Structural hairlines / control outlines. |

Literal `#000` is reserved for the preview canvas and video surfaces.

## Selection & focus

The accent is brick red. `--primary` (`#c8231e`) fills solid accent surfaces
(primary buttons, active toggles); `--ring` (`#dc3a33`) is its one-step-brighter
stroke for selection and focus, because a thin line in the fill red sinks into
near-black. `--selection` (= `--ring`), `--selection-bg` (red 18%),
`--selection-border` (red 60%), `--focus-ring` (2px `box-shadow` at 50% mix,
for `:focus-visible`).

Around `--primary` sits a short ramp for the places one red is not enough:
`--brand-ink` and `--brand-ink-soft` for accent text on dark surfaces (text
never takes `--primary` itself, it fails contrast), `--brand-bright` for hover
strokes and `--brand-deep` for pressed fills. `--audio` (teal) is for waveforms
and level meters only.

## Display type

`--font-display` is the condensed grotesque each OS already ships (no font file
is bundled). It is reserved exclusively for the LMCut wordmark (set uppercase
with `--display-tracking`). Headings, tabs, menus, buttons, dialog titles,
section labels, body copy, field labels and file names all use `--font-sans` in
normal case; timecodes and technical identifiers use the monospace stack.
`settings/uiTokens.test.ts` enforces that `--font-display` and uppercase styling
stay restricted to the wordmark.

## Status and domain hues

Translucent fills derive via `color-mix(in srgb, var(--X) NN%, transparent)`.

| Token | Value | Use |
|---|---|---|
| `--destructive` | `#f87171` | The single error role. |
| `--success` | `#3fa35c` | Ready/ok (bake-ready, meter green). |
| `--warning` | `#e0782f` | Warming/attention (meter amber). |
| `--keyframe` | `#e0782f` | Keyframes, armed stopwatches; same burnt orange as `--warning`, separate role. |
| `--tack` / `--tack-foreground` | `#3fb6c6` / `#071c20` | Tacks (agent review marks) and ink on a solid tack fill. |
| `--review-added` | `#4caf6a` | Review: added clips and stretches. |
| `--review-modified` | `#e0782f` | Review: modified or moved clips, "contains changes" badges. |
| `--review-removed` | `#f87171` | Review: removed ghosts and cut marks; same hue as `--destructive`, separate role. |
| `--review-focus` | `#ececec` | Review focus wash and hairline; neutral so it never reads as a change class. |
| `--review-foreground` | `#101014` | Ink on a solid review fill. |
| `--agent-presence` | `#a78bfa` | The agent's side of the conversation. Presence (ADR 0167): its playhead, clip outline, track label, preview frame, the agent pill. Its words: agent questions on the lane strip, question cards, replies, its checkpoints in Versions. Violet: the one hue the selection (brand red), review, `--tack` and `--audio` (teal), keyframe (orange) and success (green) leave free. The colour awaits the owner's decision. |

**The user's and the agent's.** In the shell (`styles/shell.css`) the user's
briefs take the accent: `--primary` fills an active brief's number badge and
lane mark (a span at 55%, with a `--primary` hairline), as its pin on the
player does; a closed brief's number badge settles to `--surface-raised` with
a `--border` stroke, and a finished brief's status line uses `--success`. Agent
text and marks take `--agent-presence`, so an agent's words never read as the
user's: a question's lane mark (ink `--review-foreground`) and badge, the left
rule and 10% wash of a reply, the status text of a taken brief or a question,
the selected outline of a question row or the border of an agent's checkpoint
(45% mixed into `--border-soft`), and Versions' line saying Restore is
unavailable while an agent session holds the history. The lane strip's Changes
row uses the review hues; its selected range is `--primary` (16% fill, `--primary`
edge hairlines); its playhead is `--ring`.

One-off categorical palettes (log category pills, kind badges, motif status
badges) may stay literal or use the pinned `--color-*` shades; promote to a role
only when a hue repeats across files. Timeline clip colours per media kind live
in `src/renderer/timeline/layerTheme.ts` (Color layers use the project colour
hint), not in CSS tokens.

## Neutral overlays

White at alpha: `--surface-tint` 0.04 (quiet hovers, wells), `--hover-neutral`
0.06, `--hover-neutral-strong` 0.10 (highlighted menu item), `--active-neutral`
0.16 (pressed), `--border-on-dark` 0.15 / `--border-on-dark-strong` 0.30 (strokes
on near-black surfaces). Literal exceptions: the window-frame hairline in
`base.css` and the bake-spinner arc.

## Elevation, motion, radius

| Token | Value | Use |
|---|---|---|
| `--shadow-menu` | `0 4px 16px` black 35% | Dropdowns, context menus, tooltips. |
| `--shadow-popover` | `0 8px 28px` black 45% | Floating panels, drag previews. |
| `--shadow-modal` | `0 16px 48px` black 55% | Every modal dialog. |
| `--transition-fast` | `90ms ease-out` | Hover/focus/colour feedback. |
| `--transition-base` | `150ms ease-out` | Slower ambient changes. |
| `--radius-control` / `-card` / `-panel` | 8 / 12 / 14px | Inputs, buttons and badges / cards / panels and dialogs. |

The upward-casting log drawer keeps a literal `0 -8px 28px`. Data-driven
transitions (meter widths) stay `linear` literals. Pills are literal `999px`. The
radius roles are separate from shadcn's `--radius-sm/md/lg` ramp.

## Type scale

Baselines at the 1080p Standard theme; every role scales with the layout theme.

| Token | Baseline | Use |
|---|---|---|
| `--font-size-fine` | 9px | Fine print. |
| `--font-size-micro` | 10px | Rulers, badges, kbd hints, monospace ids. |
| `--font-size-caption` | 11px | Captions, secondary metadata. |
| `--font-size-body` | 12px | Default UI text. |
| `--font-size-label` | 13px | Section labels, emphasized rows. |
| `--font-size-title` | 14px | Panel titles. |
| `--font-size-heading` | 16px | Headings, inherited root text. |
| `--font-size-display` | 22px | Splash, performance readouts. |
| `--font-size-hero` | 28px | Startup heading. |
| `--line-height-tight` / `-body` | 1.2 / 1.4 | |

`components/ui/button.tsx` is the shared action button (default/large → body,
small → caption). `settings/uiTypography.test.ts` rejects fixed pixel fonts
outside authored render content and standalone developer pages.

## Layout themes

One persisted app setting, `layout_theme`; everything else is derived. Unknown
saved values read as `1080p-standard`; invalid writes are rejected. Recipes in
`src/shared/layout-theme.ts` (ids `-wide` are shown as "Relaxed"):

| Id | Text scale | Dialog width scale | Initial window (DIPs) |
|---|---|---|---|
| `1080p-standard` | 1 | 1 | 1440 × 900 |
| `1080p-wide` | 1.1 | 1.25 | 1760 × 900 |
| `2k-standard` | 1.2 | 1.2 | 1920 × 1200 |
| `2k-wide` | 1.32 | 1.5 | 2360 × 1200 |
| `4k-standard` | 1.5 | 1.5 | 2560 × 1600 |
| `4k-wide` | 1.65 | 1.875 | 3360 × 1600 |

- All sizes are CSS px / Electron DIPs, which already include OS scaling; never
  multiply by `devicePixelRatio`.
- Main passes the saved id in each window's argv so the first frame is themed;
  settings hydration then stays the authority, for every window and portal.
- Native minimum window: 960 × width scale by 640 × text scale, capped to the
  display work area, re-applied on theme and display changes. A window below the
  new minimum grows; a smaller preset never shrinks it. Remembered geometry beats
  the preset's initial size.
- Settings tags the preset suited to the current display (`recommendLayoutTheme`:
  effective height `min(h, w × 0.75)` interpolated over 1080 → 1, 1440 → 1.2,
  2160 → 1.5, nearest preset, ties to the smaller, skipping presets whose minimum
  window does not fit). Advisory only; never applied automatically.
- Out of scope: the shell's zone arrangement, authored Text layers, composition size,
  preview rendering and export.

## Themed sizes: one entry per medium

| Medium | Entry | Rule |
|---|---|---|
| CSS | `--ui-px` and role tokens in `styles/layout-theme.css` | `calc(N * var(--ui-px))`; a length that must stay real pixels carries `/* fixed-px: <reason> */` on the same line |
| Icons | `components/AppIcon.tsx` | `<AppIcon icon={X} size="body" />`; never a pixel size |
| JS geometry | `settings/uiMetrics.ts` (`UI_METRICS`) | resolved via `layoutTheme.ts`: `uiPixels()` for boxes, constraints and hit zones; `uiScaled()` for fractional SVG geometry |

- `--ui-px` follows the text scale; dialog width roles (`--dialog-width-*`) use
  the separate width scale. Container breakpoints use rem.
- Icon roles share the text roles' baselines (`fine` 9 … `display` 22,
  `--icon-size-*`).
- A component rendering a themed JS size calls `useUiScale()`. Editing's zone
  floors live in `shell/editingLayoutModel.ts`, in baseline units.
- Track heights, log-console height and the shell's zone
  sizes (Editing's drawer, inspector and timeline, in `shell.json`) persist in
  baseline units, so a dragged size keeps its proportion across themes.
- Component-local custom properties stay in their component's CSS and are not
  roles: the lane strip's row heights (`--lane-ruler`, `--lane-markers`,
  `--lane-briefs`, `--lane-film`, `--lane-audio`, `--lane-changes` on
  `.screening-lane-strip`) are `--ui-px` multiples shared by the row heads and
  the rows.
- Never themed: composition and time-axis coordinates, render tiles, stroke
  widths, borders, shadows, native window chrome. No global zoom on canvas or
  timeline.
- `settings/uiSizing.test.ts` rejects unmarked CSS px lengths, pixel icon sizes,
  lucide glyphs rendered without `AppIcon`, and literal numbers in UI-scale
  arithmetic.

## Icons

Icons come from [lucide](https://lucide.dev/icons) (`lucide-react`, the
`*Icon`-suffixed names), drawn through `AppIcon`; colour follows `currentColor`.
Icon-only buttons carry `aria-label`; the icon is decorative. No inline `<svg>`
icons, no Unicode glyphs as icons, no second icon set. Exceptions:
`components/WindowControls.tsx` (hand-drawn 10px caption glyphs that must read as
native Windows chrome) and CSS `cursor:` data-URI SVGs (the blade cursor in
`styles/editor.css`).

## Shared dropdown chrome

`.app-menu-list` / `.app-menu-item` (+ `-check` / `-label` / `-accelerator`) in
`styles/menu.css` skin the menu bar, `AppSelect` popups and context menus. New
popups reuse them.
