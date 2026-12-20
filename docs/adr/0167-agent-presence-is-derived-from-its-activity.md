---
status: accepted
---

# Agent presence is derived from its activity, not declared

Date: 2026-12-07

## Context

The screening and editing views show where the agent is: a second playhead
named after the client, an outline on the clip it is changing, a label on the
track, a frame on the layer in the preview, and a status pill ("Claude Code ·
brief 2 · working"). Like cursors in a shared document, this is what tells the
user what the agent is doing without reading the activity log.

The agent's calls already reach the renderer: every MCP call is an
`AgentActivity` row (`shared/agent-activity.ts`) carrying the session, the
tool, its state, the history entries it recorded (`history_ids`), its effect,
the entities it names (`affected`) and its arguments (capped by
`activityDetails`), pushed as a revisioned delta (`AGENT_ACTIVITY_EVENT`).
The renderer already turns an entity into a place for the Locate button
(`renderer/agent/locate.ts`).

## Decision

### Derived, from the active session only

- **Presence is derived, never declared.** There is no MCP verb for "where I
  am". An agent would forget to call it, and a declared position can disagree
  with what the agent actually did. Presence is computed in the renderer
  (`renderer/agent/presence.ts`) from the activity it already receives; main
  sends nothing new and stores nothing.
- **Whose presence.** Only the active work session's agent has one.
  Session-less calls and other connections show in the activity log, not on
  the timeline. With no session there is no agent playhead.
- **Which rows.** Rows of the active session still retained by the activity
  store, ordered by `ended_at ?? started_at`. A running operation outranks
  every read.

### Where

- **From an operation row**, only if it recorded something
  (`history_ids.length > 0`) and was not reverted (`effect !== 'reverted'`):
  refused calls, undo, redo and restores (whose `affected` is empty) give no
  place. Its `affected` layers resolve through the project summary:
  - the composition is the one holding most of them, or the one on screen
    when it holds any;
  - the agent playhead sits at the earliest start among them; the focus span
    is the first contiguous run of their spans from there, so a ripple that
    moved every later clip does not stretch the focus to the end of the film;
  - at most a dozen layers nearest the playhead are outlined;
  - for layers the operation deleted, the presence module uses the span it
    last saw for them; a layer it never saw gives no place.
- **From a read row**, only through one table of per-tool extractors, and only
  when the time is on a timeline:
  - `render_frames` and `analyze_look`: root timeline `t_us[]` (the first
    one) or root `layer_ids`; for `render_frames`, also the layer its
    `compare` names;
  - tools that name one `layer_id` (`describe_clip`, `analyze_clip`,
    `preview_filter`): that clip, without a playhead time; the source times
    of `describe_clip` and `analyze_clip` are not mapped;
  - tools that name only media or source times (`compare_frames` by
    `media_id`, `src_us` arguments): no place.

  A tool missing from the table gives no place, never a guess from its name.
  A long operation still running that has recorded nothing yet places itself
  only through the same kind of table, by the target its arguments name
  (`match_look`: `target.layer_id`).
- **Untrusted arguments.** Arguments are agent-written and already capped and
  possibly truncated by `activityDetails`. Extractors read them only through
  type guards; a time must be a finite integer inside the composition's
  duration and an id must resolve in the project summary; a truncated payload
  (`preview`) is never parsed. Where `affected` already carries the layers,
  extractors use it instead of arguments.
- If the newest row gives no place, presence keeps the last place it had in
  this session.
- **Groups.** A place inside a Group is shown on that Group's own timeline.
  On an outer timeline it is shown at the Group's first instance with a count
  of the others; nested Groups resolve to their outermost instance on the
  shown timeline; a Group placed nowhere shows presence only on its own
  timeline.
- **Screening.** Screening's lane strip (ADR 0169) has no track lanes: it
  shows the agent playhead and focus span only, on the root composition.

### State and drawing

- `working`: an operation row is running, or one ended within a few seconds;
  `viewing`: a read row is running or the latest place came from a read;
  `idle`: the session is active and nothing ran for longer than that; no
  presence once the session ends. The idle threshold is a UI constant, not a
  contract.
- **Brief.** The pill names the session's brief and its status once ADR 0166's
  `brief` is on the session record in the activity snapshot.
- **Client name.** The pill shows the client name the connection declared;
  any authenticated client can declare any name. The tooltip adds the
  connection id.
- **Drawing.** Presence is redrawn at most once per animation frame however
  fast rows arrive, in its own token, `--agent-presence`, distinct from the
  selection, review and tack colours, so it never reads as a selection, a
  change or a tack. It never moves the user's playhead, selection or scroll.

## Consequences

- No new IPC channel, no main-process state, nothing persisted: reopening a
  project or ending the session clears presence by itself.
- A tool that reads a place but is missing from the extractor table shows no
  presence until it is added; the table is the one place to extend.
- Presence lags the agent by one activity update, which is the latency of the
  activity log itself.

Rejected: an MCP verb to declare a position (forgettable, and can contradict
the work); a main-process focus event (duplicates what the activity delta
already carries); scrolling the timeline to the agent (taking the user's view
away is worse than not showing the agent); inferring a place from a tool's
name alone (ADR 0116's rule against guessing applies to presence too);
mapping source times of read tools to the timeline (a source instant can
play at several places or none); the tack colour for presence (it already
means "a tack" in the review lane).
