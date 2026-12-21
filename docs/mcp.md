# MCP Server & Agent UX

LMCut is an MCP server. External agents (Claude Code, Claude Desktop, Codex,
Cursor, custom clients) edit the open project through a structured tool
surface, over the **`lmcut-mcp` stdio shim** (recommended) or **HTTP-direct**.
Per-tool arguments, return shapes and refusals live in the advertised catalog
(tool descriptions and schemas) — that is the contract agents read. This doc
holds what the catalog cannot: transport, conventions, cross-tool rules, and
the agent-facing UX. Agent guidance ships as one skill (ADR 0046).

## Transport & deployment

- **Streamable HTTP on `127.0.0.1:<port>/mcp`**, hosted in the Electron main
  process (`express` + the SDK's `StreamableHTTPServerTransport`,
  `main/mcp/index.ts`). Each `initialize` mints a session (`Mcp-Session-Id`);
  in-protocol notifications (progress, list changes) ride the same connection.
- **The Rust core is transport-free**: it provides its tools, resources,
  prompts and wire types over napi (`mcpCatalog`, `mcpCallTool`,
  `mcpReadResource`, `mcpListPrompts`, `mcpGetPrompt`); main forwards its output
  verbatim. The advertised catalog is the union of the Rust catalog and the TS
  tables (`MCP_TOOL_DEFS`, `MOTIF_TOOL_DEFS`, the export tools), deduplicated by
  name with TS winning (`main/mcp/mcpCatalog.ts`).
- **The stdio shim** (`src/cli/`, built by `scripts/build-cli.mjs`) runs under
  `ELECTRON_RUN_AS_NODE` — the LMCut binary is its Node runtime. The app
  copies it to `<userData>/cli/lmcut-mcp.cjs` at every startup; client
  configs point at that copy, the only path stable across upgrades on all three
  OSes (an AppImage mounts at a random point). `<userData>` is
  `<appData>/LMCut`, named from package.json's `productName`, which must stay
  set: electron-builder's `productName` is not written into the packaged
  package.json. The shim re-reads `mcp_auth.json` on every (re)connect, so port
  re-picks and token rotations self-heal and its config carries no URL or token.
- **Shim catalog = synthetic ∪ (app reachable ? real catalog : ∅).** Always
  present: `lmcut_status` (endpoint state, next steps, a `Project:` line;
  read-only) and `launch_lmcut` (detached GUI spawn, bounded wait;
  idempotent). `tools/list_changed`
  fires on every bridge transition, so one session upgrades when the app comes
  up and degrades when it closes. While bridged the app's notifications are
  forwarded verbatim. Subcommands: `info` (exit 3 when the app is down), `print-config`,
  `list-tools`, `help`.
- Port and bearer token persist in `<userData>/mcp_auth.json`; an occupied
  saved port falls back to a fresh one and rewrites the file. One server per
  running instance. Localhost only; remote access is out of scope.

## Authentication & security

- 32-byte random hex bearer, written `0600` (POSIX only; Windows maps it to
  read-only). It cannot be encrypted because the shim is a plain Node process.
- Enforced on every `/mcp` request by main's middleware (`401` otherwise),
  constant-time compare. DNS-rebinding protection: `allowedHosts` is the
  loopback bind only; `Origin` is left unrestricted for non-browser clients.
  The bind is loopback-hardcoded.
- The token stays hidden until the user opens **Connect agent**; *Refresh*
  rotates it in place (same port). Shim configs carry no token. The HTTP
  snippet with the token is printed to stdout only in unpackaged dev / e2e
  runs. Cloud API keys live in the OS keyring (`safeStorage`), never in
  project files.

## Connection UX

**Settings → Agent → Connect agent**:
- **Primary: stdio shim config**, one snippet per client (Codex TOML, Claude
  and Cursor JSON) plus a self-configuration prompt; paths are generated from
  `process.execPath` and `app.getPath("userData")`. The `Generic` tab prints
  the connection facts unwrapped, because MCP standardises the protocol, not
  the config file (`mcpServers` is a Claude Desktop convention). An `mcp add`
  one-liner accompanies a snippet where the client's CLI can express the whole
  entry (Codex and Claude Code for stdio; Claude Code alone for HTTP —
  `codex mcp add --url` takes only an env-var name for the bearer). Windows
  paths are double-quoted for Git Bash and PowerShell.
- **Advanced: HTTP-direct** — URL, masked token, the same snippets in URL +
  header form; breaks when the app is closed and goes stale when port or
  token change. Until the shim bundle exists (dev before `build:cli`) HTTP
  renders as primary; "starting…" shows until the port is bound.
- **`initialize` carries `instructions` on both transports**: the session
  etiquette in ten lines (`main/mcp/instructions.ts`). The app's server sends
  it, and so does the shim, which answers `initialize` itself and bundles the
  same file, so a stdio and an HTTP-direct client read identical text. The
  etiquette is pinned equal to the head of the shipped skill; the last line
  names the app version and the served skill, so an agent whose skill copy
  carries another `metadata.version` knows to read that instead. `serverInfo`
  is `lmcut` (`lmcut-mcp` through the shim) at the app version (a bare dev
  `electron out/main/index.js` reports Electron's).
- **The skill**: `skills/lmcut/` staged with its required docs by
  `scripts/build-skills.mjs`, its SKILL.md stamped with the app version as
  `metadata.version`, shipped as an extraResource, and mirrored to
  `<userData>/skills/` at startup (`main/mcp/skillsInstall.ts`): that folder
  is the app's and holds exactly the bundle, so a file a release removed is
  deleted. The panel shows an install prompt pointing at that folder, plus
  the path, an open-folder button and a note that the agent's own copy does
  not update itself. The state describes the app's copy only: `current`,
  `stale` or `unavailable` with its fault; the panel shows the fault with
  *Try again* (no restart), and a packaged build that is not `current` raises
  a startup notice that main retracts by re-broadcasting `app:notices`.
- **The served skill**: the same bundle over MCP, on SEP-2640's resource
  mapping (`main/mcp/skillResources.ts`): `skill://lmcut/SKILL.md` is listed,
  the files beside it read by their relative paths
  (`skill://lmcut/{+path}`). It is the running version's, needs no copy and
  no open project; a client without resources reads the same files with
  `read_project { view: "skill", path? }`. The
  `io.modelcontextprotocol/skills` extension is not declared (no `skills/list`
  or `skills/get`), because hosts have barely adopted it; the URIs conform, so
  declaring it later is additive.

## Multi-agent semantics

- The single-writer actor serializes all mutations regardless of source; each
  tool call commits or rejects whole.
- Every MCP call records as `Agent { client }`, `client` being the name the
  client declared in `initialize` (control chars stripped, ≤ 64 UTF-8 bytes,
  `mcp` when absent; through the shim, the downstream client's name). UI edits
  record as `User`. The tag shows in history, checkpoints and the status log.
- No edit locks or per-agent state; a conflicting commit fails its invariants
  and the agent re-reads and retries.
- The work session owns the history lock (`begin_agent_session`, `lock: true`
  by default). While it is held, every revert path (`undo`, `redo`, `jump_to`,
  `restore_checkpoint`, Revert all) from any other source fails with
  `HistoryLocked` (`invalid_request`), which names the holder and tells the
  caller to wait or ask the user. The owning connection's own reverts pass, so
  an agent undoes its own mistake without unlocking. The lock gates reverting
  only; edits still commit and record (`features.md#undo-stack-scope`). The
  session's end, its connection closing and the Agent panel's Unlock release it.
- A work session belongs to a connection, and a connection can vanish without
  a `DELETE`. The host closes a session whose client is gone (its standalone
  SSE stream closed for 90 s, or no request for 30 min when it never opened
  one — `REAPER_DEFAULTS` in `main/mcp/index.ts`); the shim terminates its app
  session when stdin closes; `begin_agent_session { force: true }` is the
  takeover (it ends the stale session and begins the caller's). `AgentSessionBusy` / `AgentSessionOwnerMismatch`
  (`invalid_request`) carry the `holder`, also visible in `project://session`.
- `transcribe_clip` and `describe_clip` are clip-compute jobs (ADR 0121,
  `main/compute/jobs.ts`): a call with a `progressToken` gets
  `notifications/progress` on each phase change and at least every 15 s; an
  identical call (same source span and answer-changing args) joins the running
  job; only `notifications/cancelled` from every attached caller, or the app's
  Cancel, cancels it — a disconnect does not; a cancelled call answers
  `isError` with code `cancelled`.

## Tool surface conventions

- One declarative table per side single-sources schema and dispatch:
  `MCP_TOOL_DEFS` (`main/state/mcp-commands.ts`) for TS tools, `tool_table!`
  for Rust tools. Every schema property has an explicit `type` (clients coerce
  untyped fields to strings). Every tool has `annotations` — `readOnlyHint`
  on reads, `destructiveHint` on writes (true for removals and reverts),
  `idempotentHint` on sets (and `import_media`), `openWorldHint: false` on
  every tool that stays on this machine and `true` on `transcribe_clip`,
  `describe_clip` and `synthesize_speech`, whose engine may upload — and the
  agent panel's read/write split reads the same flag. An argument a tool does
  not take is refused naming the accepted set (a renamed one names its
  replacement), never dropped.
- **Names** follow `<verb>_<resource>`, `delete_*` for every removal, one
  `update_*` per resource with optional fields; a field's set and clear are one
  tool taking `null`. A rename is a break: the old name gets `unknown tool`
  (ADR 0074), with no exceptions.

Six rules hold across the surface, each with its gate (ADR 0156 records the
first two):

1. **No silent no-op, no silent degrade.** A write that would ignore, drop or
   not apply an argument refuses: an empty patch, a flag call naming no flag, a
   `null` on a field where null means nothing, a time a few µs off a key. A
   `null` arm is advertised only where it means something (`label: null`
   clears, `t_end_us: null` makes a point). A read or render that delivers less
   than asked refuses, or says so in a typed field. Gate:
   `mcp.no-silent-outcomes.test.ts` sends every optional and nullable field of
   every write tool (TS, Motif, export, Rust) alone on a fixture project and
   fails unless the state changed or the call refused; its exceptions are an
   explicit list, each with a reason.
2. **The time base is in the name.** `t_*` is timeline-absolute (the owning
   composition's clock), `src_*` source-absolute (the media file's own time),
   `local_*` layer-local (µs from the layer's `t_start_us`); a role word comes
   after the base (`t_cut_us`, `t_edge_us`, `t_from_us`, `t_end_us`). A bare
   `_us` / `_s` is a duration (`duration_us`, `pad_us`, `delta_us`). A result
   in source time for a layer carries that layer's `mapping { layer_id,
   t_start_us, src_in_us, rate: {num, den}, source_phase? }`: timeline
   `t = t_start_us + (src − src_in_us − source_phase.in) / rate`.
   `project://tracks` envelopes carry `media_id` and `rate` (when ≠ 1) for the
   same sum. Gate: `mcp.time-base-names.test.ts` walks every input property
   and every result key a description documents; its exceptions are explicit
   lists (stored names whose rename is a project or preset migration).
3. **One error mapper on every route.** Every refusal, from TS, Rust, export,
   render, Motif or file IO, leaves in one shape through one mapper, and no
   result text carries Electron's IPC wrapper, a bare errno or an event name no
   MCP client receives (*Error model*). Gate: `mcp.error-vocabulary` over the
   whole catalog.
4. **Background state is readable.** No agent should need `sleep`, `pgrep` or a
   cache listing to learn what the app is doing:
   - A media card (`media://{id}`, each `project://media` row, the
     `import_media` answer) carries `derivatives`: `waveform` / `conform`
     (audio), `thumbnails` / `proxy` (video; no `proxy` for a Bypass route;
     `proxy` is the one the source plays from, ready once the quick proxy is,
     since the export master is built only when an export needs it),
     each `"pending" | "running" | "ready" | { "failed": "<reason>" }`. Main
     keeps the job events no MCP session receives
     (`main/state/derivative-jobs.ts`). Shot detection is not a derivative: the
     call that needs it runs it.
   - A "not ready" refusal (`DerivativeNotReady`) carries `{ media_id,
     derivative, state, retry_after_s }`; a failed job says so with its
     `reason` and `retry_after_s: null`, and `import_media` of the same file
     re-runs it.
   - A busy admission (`ResourceBusy`) names its `holders` (`[{ kind,
     media_id?, mib, threads }]`, from the native ledger) and `retry_after_s`.
     A claim larger than the whole working allowance is `ResourceBudget {
     needed_mib, allowed_mib, setting, memory_target_mib }`, which no wait
     admits.
   - `get_export_status { wait_s ≤ 60 }` blocks until the job's state changes.
     An export never fails busy: it waits in `queued`, with `queued: { reason,
     holders }` in the same holder shape, until admitted or cancelled; while it
     waits no new background claim is admitted. An admitted export whose mux
     waits for a CPU slot reads `queued` the same way, then returns to
     `finalizing`.
   Gates: `derivative-jobs.test.ts`, `faultText.test.ts`, the governor's holder
   tests (`native/src/resources.rs`).
5. **Guidance reaches every transport.** Both transports send the same
   `initialize` instructions, whose last line names the app version, so a
   stale skill copy is detectable (*Connection UX*). The skill carries process
   only (ADR 0046): skill or prompt prose that restates a tool's contract is a
   review failure, fixed in the description. Gates: `instructions.test.ts`
   (the etiquette equals the skill's head), `mcp.skill-conformance` (every
   name the skill uses is advertised).
6. **A tool names its nearest sibling** in *Siblings* below: one line on why
   both exist. The descriptions route both ways: the first sentence states
   the axis the tool owns, and the last names the sibling for each
   neighbouring intent. An agent that sees a tool through a search sees only
   it, not the neighbour that would have told the two apart. Before adding a
   tool, check an existing tool's arguments: two verbs that differ by one
   boolean are one tool with a flag. Review gate.

### Projects and the no-project rule

The actor always holds a project (a startup placeholder, or the one just
closed), so "a project is open" is a host fact: set where Open, New Project,
Save As, `open_project` and `create_project` land, cleared on Close Project.

**No project open ⇒ every project tool refuses** with `NoProjectOpen` and
dispatches nothing. Default-deny: only `APP_SCOPE_TOOLS` /
`APP_SCOPE_RESOURCES` in `main/mcp/mutationTools.ts` answer — the
Motif library tools, the export preset tools,
`get_export_status`, `cancel_export`, `retry_export`, `open_project`,
`create_project`, `list_library`, `delete_from_library`, `read_project` for views `session` / `effects` / `taste` /
`skill`, and the resources `project://session`, `project://taste`,
`effects://catalog`, `motifs://current`, `filters://library`, `skill://lmcut/*`. One predicate (`servesWithoutProject`) serves both gates;
`mcp.project-scope` sweeps the whole catalog. `install_motif` with no project
open proposes as usual; approved then, it rebinds no layers. The renderer is
not gated.

Agents open or create a project **only when the user asked for that one**;
otherwise they ask. `project://session` reports `project` (null when none),
`recent_projects` and `default_parent_folder`. `open_project` takes an
absolute project folder; both tools flush the previous project, drop its
history and checkpoints (as UI Close + Open does) and report `replaced`; the
renderer follows via `project:opened`. `open_project` on the folder already
open (compared by resolved real path) reloads nothing and answers
`{ name, dir, replaced: null, already_open: true }`. `create_project` validates the name with
the New Project dialog's rules (`shared/newProject.ts`), defaults the canvas to
1920×1080 at 60 fps and refuses a missing `parent_folder` when no default
exists.

## Resources

Every read names ids the way edit records do (`media_id`, `layer_id`,
`track_id`, `effect_id`, `composition_id`, `marker_id`, `link_id`,
`transition_id`, `tack_id`); no row answers a bare `id`. Two stored shapes
keep their own key: a marker's `anchor { layer, src_us }` and the work
session record in `project://session`. Inside `project://layers/{id}`, keys and
path nodes keep their stored `id` (`get_param_track` answers them as
`keyframe_ids`).

| URI | Returns |
|---|---|
| `project://composition` | one composition's settings only (`composition_id`, no tracks); `?composition=<id>` for a Group's |
| `project://compositions` | every composition (`composition_id`, label, duration) with `ref_count` (Group layers pointing at it; 0 = root or orphan) |
| `project://media` | the media pool keyed by media id; each row is the item with its `media_id` and `derivatives` |
| `project://tracks` | a composition's tracks (`track_id`, `enabled`, `locked`, `role`) with layer **envelopes** keyed like the edit records (`layer_id`, `effects[].effect_id`) and carrying what tells layers apart: `media_id`, Text `content` (first 80 chars), Audio `role`, `motif_id`, a Group's `composition_id`, `rate` when ≠ 1, an effect's `asset { media_id }` and its mask's `shape` when set (the mask's tracks are `project://layers/{id}`'s) — what an agent plans timeline edits against |
| `project://layers/{id}` | one layer in full (`layer_id`, params, effects with `effect_id`), from any composition; stored key times as `local_t_us` |
| `project://markers` | a composition's markers as marker records (`marker_id`, `t_us`, `t_end_us`, `anchor`) |
| `project://links` | a composition's links as link records `{ link_id, composition_id, members }` |
| `project://transitions` | a composition's transitions as transition records (`transition_id`, `from_layer_id`, `to_layer_id`) |
| `project://settings` | editing preferences, `audio_roles` (role gain / mute / solo) and `metadata`; `modified_at` moves on every recorded edit and is restored by undo/redo/restore — compare for change, not order |
| `project://taste` | the merged style (`extends` in `TASTE.md`, else `lmcut-default`) + overrides: roles, tokens, example `motifs` per role, `fonts` per slot (`wanted`, `resolved`, `missing`) resolved against what renders here — core, project fonts, the library and installed families; absent until this machine's fonts are scanned, provenance, diagnostics, revision. Pixel tokens are for a 1080-px frame. Read fresh every call; the app never writes `TASTE.md` |
| `project://session` | active work session (or null; `brief_id` names the brief it serves), recent sessions, history lock, `project_id` (the open project's id, which a pointer names; null on the start screen), `project`, `recent_projects`, `default_parent_folder` |
| `project://tacks` | the opening's tacks, oldest first (see *Tacks*) |
| `project://briefs` | the user's briefs, oldest first; `?status=` and `?composition=` filter; subscribable (see *Briefs*) |
| `project://briefs/{id}/changes` | what the sessions serving a brief changed since the review baseline, shared entities marked, with their history entries (see *Briefs*) |
| `project://history` | recent ops and checkpoints (no snapshots); see below |
| `project://compiled` | compiled audio IRGraph |
| `composition://meter` | preview master-bus level `{ live, rms_db, peak_db }`, pushed ~2 Hz, `live: false` after 2 s of silence; a tap on what the user hears, never a render. Per-role meters reach no MCP surface ([audio.md](audio.md#meters)) |
| `media://{id}` | one pooled file as a card (`used_by`, `derivatives`, sub-resources). `resources/list` names one per file and `list_changed` fires on pool changes, so clients can @-mention media |
| `media://{id}/thumbnail` | middle thumbnail JPG |
| `media://{id}/frame/{src_us}` | frame at a source time, lazy-cached |
| `media://{id}/waveform` | peaks file |
| `media://{id}/analysis` | deterministic shot report at default params (`analyze_clip`'s `src_*` shape, no `mapping`), computed on a miss, shared with `analyze_clip` |
| `media://{id}/description` | cached clip descriptions for the app's preferred engine and settings; `404` until `describe_clip` (purpose `clip`) ran; never runs inference |
| `media://{id}/shot-description` | the same for purpose `shot` |
| `filters://library` | the app's filter library: saved filters and looks for any project (`list_library`'s answer); no project needed |
| `effects://catalog` | every effect kind with param defaults, ranges and the keyframe path; `asset: "Lut"` on the kind that reads a LUT; `shader` (declared params, the app's meta, the WGSL) on a built-in shader filter; `custom_filter` (the WGSL contract) and, with a project open, `project_filters` |
| `motifs://current` | Motif catalog without HTML (same as `list_motifs`) |

Templates (`resources/templates/list`, RFC 6570): `project://layers/{id}`,
`project://composition{?composition}`, `project://tracks{?composition}`,
`project://markers{?composition}`, `project://links{?composition}`,
`project://transitions{?composition}`, `project://tacks{?composition}`,
`project://briefs{?status,composition}`, `project://briefs/{id}/changes`, `media://{id}`, `media://{id}/thumbnail`, `media://{id}/frame/{src_us}`,
`media://{id}/waveform`, `media://{id}/analysis`, `media://{id}/description`,
`media://{id}/shot-description`. `?composition=` is the only query a
`project://` read takes, besides `?status=` on `project://briefs`; an unknown key or a scope on a project-wide read is
refused, never answered with the root. A `media://*` read before its
derivative exists is resource-not-found with `DerivativeNotReady` data
(`media_id`, `derivative`, `state`, `retry_after_s`); a failed job reads
failed with its reason. The job events themselves reach the renderer only, so
no remedy names them.

`read_project { view }` serves the same views as a tool for clients without
resource support (`READ_PROJECT_VIEWS`, plus `media_thumbnail` / `media_frame`
as image blocks), through the same function, so the two never disagree.

**`project://history` positions.** `ops` is a window (the last 100 of a
200-entry cap) and `cursor` is an absolute stack index. `window_start` is the
absolute index of `ops[0]`; `jump_to` takes an op's `op_id`, which no eviction
shifts. `evicted` counts entries dropped off the front at capacity (the Initial entry included).
Only `window_start === 0 && evicted === 0` means `ops[0]` is the project's
start. Each op carries `summary`, `label_key`/`label_args`, `affected` and
`entity_labels` (resolved against whichever snapshot still holds each ref, so
deleted entities keep a name).

## Tools

### Results, snapping and refusals

- **Every edit answers with the committed record**, read back from the commit's
  snapshot (`structuredContent` + the same JSON as text) — never a bare id.
  Layer answers are the envelope plus `siblings` (link members carried),
  `moved` (what a ripple or transition placement shifted) and `adjusted`
  (`{ field, requested, applied, reason }`). Readers live in
  `main/state/mcp-results.ts`.
- **Snap and echo, clamp and refuse.** A sent time changes in exactly one way:
  it lands on the layer's lattice (composition frame grid, or 48 kHz samples
  for Audio), with `reason: "grid"`. Every adjustment the UI's drag would make
  for a user who sees the ghost (floor at 0, clamp at the other edge or source
  end) is a refusal over MCP before any write (`NegativeLayerStart`,
  `TrimEdgeOutOfRange`). The mutations share one implementation; MCP parsers
  set `strict`. The one other adjustment is a Motif whose new props shorten
  its content (`reason: "content"`).
- **Composition scope.** Layer ids are unique project-wide, so layer-addressed
  tools take no scope and a layer inside a Group is edited like one in the
  root. `composition_id` on a tool that names a `track_id` is a cross-check;
  tools that pick or spawn a lane take it to choose the composition (root when
  omitted). A move never crosses compositions (`CrossCompositionMove`), a set
  never straddles two (`CrossCompositionSet`); only `create_group`,
  `add_group_members`, `ungroup_layer` and `move_layers_to_composition` move a
  layer between compositions.
- **Unrecorded writes** (undo walks past them): `set_track_flags`,
  `set_role_flags`, `update_composition`, `set_project_settings`, checkpoints,
  work sessions, the history lock and the tack verbs. Every other edit is one
  recorded commit.

### Siblings

One line per tool with a near neighbour: why both exist (convention 6).

- `move_layers` vs `shift_layers`: a named set and its link partners vs every
  layer from a time on, named by none.
- `move_layers` vs `trim_layer`: a move keeps the window and changes placement;
  a trim changes one edge of the window.
- `move_layers` vs `move_layers_to_composition`: within one composition vs into
  another (the only crossing besides the Group tools).
- `move_layers` vs `restack_layer`: a named lane or a time vs drawing order
  against an anchor layer or track, time kept.
- `move_layers_to_composition` vs `add_group_members`: lands at a chosen time
  on the destination's clock vs keeps the members' place on the outer
  timeline.
- `move_layers` vs `paste_layers`: one landing vocabulary; a move relocates the
  set, a paste copies it.
- `paste_layers` vs `add_layers`: copies existing layers with their params,
  keys and effects vs places new content from media, text or a Motif.
- `trim_layer` vs `retime_layers`: a trim changes the source window and the
  span; a retime keeps the window and changes the rate, so the span follows.
- `split_layer` vs `auto_split_by_shot`: cuts at the times given vs at the
  cached shot scan's boundaries.
- `delete_layers { ripple: true }` vs `shift_layers` with a negative delta:
  removes layers and closes their spans vs closes an empty gap.
- `remove_pauses` vs `delete_layers { ripple: true }`: finds, splits and closes
  pauses inside one clip vs deletes whole layers.
- `detect_pauses` vs `remove_pauses`: the same detection, read-only vs cut.
- `detect_pauses` vs `analyze_audio`: pauses in what plays (effect bake, link
  member) vs onsets and energy of a media item's source audio.
- `rename_layer` / `set_layer_flags` vs `update_layer_params`: a layer's
  envelope (label, enabled, locked) vs its kind's params.
- `set_layer_flags` vs `set_track_flags`: the named layers vs a whole track,
  whose lock refuses every edit on it.
- `set_track_flags` vs `set_role_flags`: a track's `enabled` / `locked` vs
  mute and solo per audio role (audio mixes by role, ADR 0023).
- `set_role_gain` vs an Audio layer's `gain_db`: the role's fold over every
  clip in it vs one clip.
- `restack_layer` vs `move_track`: one layer's z-order among the tracks vs a
  whole track's place.
- `update_layer_params` vs `set_param_track`: static values for several fields
  of one kind (each flattens that field's animation) vs one param's whole
  track, static or keyed.
- `set_param_track` vs `set_keyframe`: replaces the whole track vs inserts or
  updates one key by time.
- `set_keyframe` vs `update_keyframe`: by time, value first vs by id, for
  retime, easing, sides and continuity.
- `set_position` vs `set_param_track`: the position record (XY or Path, keys
  in `local_t_us`) vs one scalar track in timeline `t_us`.
- `set_position` vs `translate_position`: replaces the record vs offsets it in
  either mode.
- `update_layer_params` x/y vs `set_position`: one static spot (flattening XY
  motion; Path refuses it) vs the whole record, motion included.
- `add_effect` vs `update_effect`: adds a working effect with its params vs
  patches one already on the layer.
- `create_filter` vs `preview_filter`: writes a filter into the project vs
  draws a draft on a layer through the export path, writing nothing.
- `create_filter` vs `update_filter`: a new effect kind vs a new revision of
  one, which every layer using it redraws.
- `create_filter` vs a built-in shader kind (`vhs`, `crt`, `glitch`, …): a
  treatment the catalog does not have vs one it ships, ready with an `amount`.
- `create_filter` vs `create_lut`: a shader computing each pixel (it can read
  neighbours, time and noise) vs a table mapping each colour to another.
- `create_filter` vs `save_look`: a new effect kind vs a named chain of
  effects that already exist.
- `create_group` vs `add_layers` kind `group` vs `add_group_members`:
  pre-composes layers into a new composition vs places another instance of one
  vs moves layers into an existing Group.
- `ungroup_layer` vs `delete_composition`: dissolves a plain Group layer into
  its members vs removes a composition nothing places.
- `delete_media` vs `delete_layers`: removes a pool item (`force` cascades to
  its layers; for a LUT, to the effects and look templates reading it) vs
  removes placed layers, leaving the pool.
- `import_media` of a `.cube` vs `create_lut`: a LUT file on disk vs one an
  agent writes as text; both answer a `Lut` media record.
- `create_lut` vs `match_look`: a table the agent computes itself vs one the
  host fits from a reference picture and applies to a layer.
- `save_look` vs `save_to_library`: a look kept in this project vs a filter or
  look copied into the app library for every project.
- `apply_look` vs `add_effect`: a saved chain appended at once (or as one
  Adjustment layer) vs one effect.
- `list_looks` vs `list_library`: what this project can apply now (built-ins
  and its own) vs what the app keeps, which `use_from_library` copies in.
- `use_from_library` vs `apply_look`: brings an entry into the project as its
  own filters and look vs puts a look on layers.
- `update_marker` vs `set_marker_anchor`: a marker's time, range, label, note,
  colour vs whether it follows a clip.
- `add_marker` vs `create_tacks`: the user's saved content, only when asked vs
  a review mark of this opening, recorded nowhere.
- `update_tack` vs `delete_tacks`: text, kind and status vs place (a tack's
  place is fixed; delete and re-create to move one).
- `resolve_pointer` vs `project://tracks` / `project://layers/{id}`: a place
  the user pasted, read whole, vs the reads to use when the ids are already
  held.
- `search_moments` vs `resolve_pointer` / `describe_clip`: find where words
  are said or a thing is shown, from text and cached descriptions, vs read a
  place already known / compute a description that is not cached yet.
- `apply_transcripts` vs `apply_subtitles`: an engine's transcript with word
  timing vs a `Subtitle` item's cues as authored.
- `transcribe_clip` vs `extract_clip_audio`: the app's engine transcribes vs
  you get the source audio for your own model.
- `correct_caption_text` vs `update_layer_params`: words aligned from a
  verbatim script across every cue vs one Text layer's content.
- `restyle_to_taste` vs `update_layer_params`: back to the style's tokens vs a
  hand-set value.
- `analyze_clip` vs `describe_clip`: deterministic shot boundaries and stats vs
  a model's description of what is in the shots.
- `compare_frames` vs `render_frames`: two source frames compared by numbers vs
  the composed output as JPEGs.
- `analyze_look` vs `analyze_clip`: what one frame or region looks like (tone,
  colour, palette) vs where shots change and which spans are dark, soft or
  frozen.
- `analyze_look` vs `render_frames`: a look as numbers vs as pictures; both
  draw the timeline the same way.
- `render_frames` vs `preview_motif`: the timeline as export renders it vs one
  Motif's own canvas at its own times.
- `render_frames` vs `check_composition`: pixels to look at vs findings from
  project data against craft and taste.
- `undo` vs `jump_to` vs `restore_checkpoint`: one op back vs to any op of the
  history window vs to a named state that survives eviction.
- `create_checkpoint` vs `begin_agent_session`: begin already makes one, so a
  separate checkpoint is a restore point the user names.
- `read_project` vs the resources: the same views through one function, for
  clients without resource support.
- `open_project` vs `create_project`: an existing folder vs a new project.
- `update_composition` vs `set_project_settings`: one composition's canvas,
  fps and duration vs project-wide editing preferences.
- `list_export_presets` vs `get_export_options`: the preset library vs the
  resolved settings one job would use.
- `start_export` vs `export_captions`: a rendered file as a job (with
  `captions_file`, its subtitle file beside it) vs a caption body answered
  inline.
- `list_motifs` vs `read_motif`: the catalog rows vs one Motif's files.
- `open_motif_draft` vs `update_motif_files`: opens or copies a draft (a
  linked folder you edit with your own tools) vs writes its files when the app
  cannot read your folder.
- `install_motif` vs `export_motif`: proposes a publication the user approves
  in the app vs saves a ZIP to a path.

### Analysis tools

- `analyze_audio { media_id, src_start_us?, src_end_us? }` — the original
  source audio of a media item (before gain, fades, effects, mix): waveform,
  onsets (`src_us`) and energy changes from the finest waveform cache, ≤ 60 s
  windows. Envelope estimates, not
  beats or LUFS. To show candidates, tack them; analysis never edits.
- `detect_pauses` — pauses from the peaks of what plays: the baked effect
  sibling's when ready, else the media's (`peaks_source` `fx`/`raw`). A
  VideoClip resolves to its linked Audio member sharing its media
  ([features.md](features.md#pauses)). Levels are dBFS: `threshold_db`
  (default -34) and `noise_floor_db`, what to derive a threshold from (null in
  silence). `min_pause_us` defaults to 500000. The 80 ms bridge (a louder run
  that does not end a pause) is a constant, as in the UI, so a reviewed
  detection is the set a cut repeats.
- `remove_pauses` — the same detection, or `pauses` (reviewed
  `detect_pauses` ranges, cut exactly as given), then cut each pause's core
  (keeping `pad_us`, default 100 ms, at each end) and close the gaps, as one
  recorded edit. Linked partners are cut on the frame grid together. Refuses
  whole with `delete_layers { ripple: true }`'s refusals by name, and a
  reviewed pause outside the clip, overlapping another or no longer than its
  pad. For review first, use `detect_pauses` + one `create_tacks` batch, then
  `remove_pauses { pauses }` with the ranges the user kept. The project's
  `pause_review` setting speaks `threshold_db` too (stored as amplitude).
- `analyze_clip`, `describe_clip`, `compare_frames` read a video's SOURCE and
  are addressed like it: `media_id` (a pooled item, placed or not — B-roll is
  scanned and described without scratch layers) or `layer_id` (a VideoClip:
  the answer is clipped to the source it plays and carries its `mapping`).
  Either way the answer is `src_*`.
- `analyze_clip` — deterministic shot boundaries (`src_start_us`,
  `src_end_us`, `src_keyframe_us`), `cut_scores` (`src_us`) and per-shot
  stats from three frames (near each end and the midpoint): `brightness`
  (midpoint mean luma 0..1), `motion` (1 − SSIM of the end frames),
  `sharpness` (variance of the Laplacian of 0..1 luma, about 0.001–0.05;
  relative within a source) and the flags with their thresholds — `black`
  (all three below luma 0.02), `freeze` (SSIM ≥ 0.985 across them), `fade` (a
  monotonic luma ramp ≥ 0.15 touching below 0.10). Defaults `sensitivity=0.4`,
  `min_shot_us=500000` (`shot_default_opts`), `passes` shots, stats, events.
  Stats are advisory (proxy decode); flags are deterministic. Spots inside a
  shot are the opt-in `passes: ["spans"]`: one decode of the same input
  (720p proxy preferred) sampled every `step_us` (default 500000,
  100000–10000000) at 160 px, measured with the same luma / Laplacian / SSIM,
  answers `spans: [{ kind, src_start_us, src_end_us, value }]` sorted by
  start. `dark`: mean luma < 0.08 for ≥ 0.5 s, `value` the mean luma;
  `soft`: sharpness < 35 % of the source's median (non-dark samples) for
  ≥ 1 s, `value` the mean sharpness over that median; `frozen`: adjacent-sample
  SSIM ≥ 0.985 for ≥ 1 s, `value` the lowest SSIM. Each measurement stands for
  one step, consecutive ones merge before the minimum applies, a dark sample
  counts only as dark, and a span reaching the last sample ends at the source
  duration. A layer's spans are clipped to its window. Cached per (source,
  tier, `step_us`) beside the shot report; `compare_frames` stays the tool for
  one targeted pair.
- `compare_frames` — pHash Hamming distance + MSSIM of two source frames
  (`{ media_id | layer_id, src_us }` each);
  `similar` = `phash_hamming <= 10 && ssim >= 0.5`. Cross-aspect pairs lean on
  the pHash.
- `describe_clip`, `transcribe_clip`, `extract_clip_audio` — see *Speech* and
  *Video understanding*.
- `analyze_look { t_us | layer_ids | media_id + src_us?, rect?, without? }` —
  the numbers of a look, for matching a reference, judging a grade or naming
  a style. Timeline frames (`t_us` 1–24, or `layer_ids` sampled as
  `render_frames` samples them, ≤ 24) are drawn by the `render_frames`
  pipeline at 640 px (wider for a `rect`, so the region keeps about 640 px
  across), with its refusals; `without: ["effects"]` measures the ungraded
  picture. `media_id` reads one source frame of a Video or Image item with
  nothing rendered: a still from its own file (`src_us` must be 0; ffmpeg's
  `media://{id}/frame/0` is the fallback), a video at `src_us` through
  `media://{id}/frame/{src_us}` (default 0); an item whose file is gone or
  changed is refused like any source read (`SourceMissing` /
  `SourceChanged`), and a picture over 1920² pixels is scaled down before
  measuring. Exactly one of `t_us`, `layer_ids` or `media_id`. `rect` is a
  normalised region `{ x, y, w, h }` (0..1 from the top left, inside the
  frame): the "selected part of the frame". Each frame answers `luma`
  (p1/p5/p50/p95/p99 of Rec. 709 luma on display values 0..1 and the percent
  clipped at ≤ 2/255 or ≥ 253/255), `zones` (mean display RGB 0..255 and
  share in shadows, midtones, highlights: luma thirds), `white_balance`
  (`temperature`, `tint`: the `white_balance` effect setting that neutralises
  the cast, measured on near-neutral pixels, or the whole frame when under
  2 % are; `cast` warm/cool/neutral; clamped to the effect's ±100),
  `saturation` (HSV, mean and p95), `contrast_rms` (luma standard deviation),
  `palette` (up to five colours, k-means in CIELAB, deterministic, with
  shares), `noise_sigma` (Immerkær, 8-bit steps; frames arrive as JPEG, so
  compare within one source) and `sharpness` (mean Sobel magnitude of luma,
  0..1). Several frames add `summary`: each scalar's `mean`, `min`, `max`.
  Pure functions in `shared/look/analyze.ts`. Read-only.

### Edit tools

Each maps to an actor command ([data-model.md](data-model.md) "Mutation
surface").

Media and tracks: `import_media { paths }` (1–50 absolute or
project-relative paths, every one checked before any is imported — a
directory or missing file refuses the call; answers `media: [record]` in path
order; a file the pool already holds — same file or same bytes — answers
`existing: true`, so the tool is idempotent, or relinks a missing item and
answers `relinked: true`; files outside `Media/` are copied in, ADR 0151, and
each record's `path` / `path_rel` name the pooled copy — reserved under
`Media/` when the copy is queued, with `copying: true` until it lands;
subtitle documents become `Subtitle` items; a `.ttf` / `.otf` becomes a
`Font` item whose record carries `font: { family, weight: [lo, hi], italic }`
read from the file — WOFF / WOFF2, collections, files over 32 MB and files
naming no usable family are refused before anything is written, and a Font
item placed as a layer is refused with the family to set instead
([captions.md § Fonts](captions.md#fonts)); `.svg` is rasterised once to a
2048-px PNG; a `.cube` becomes a `Lut` item whose record carries
`lut: { dims, size, title }` — over 8 MB, past 65³ / 4096 points, or not a
valid table is refused before anything is written, and a Lut placed as a layer
is refused, ADR 0175), `create_lut { cube_text, name }` (the same checks on
text, before any write; `name` reduced to a safe file stem; staged and
imported like a file, so the same text answers the same item),
`match_look { reference, target, strength?, apply_to?, effect_id?, name? }`
(the reference is a pooled still or video frame `{ media_id, src_us? }`,
read from the item's own bytes, or a root timeline frame `{ t_us }`; the
target layer is read as export draws the root at `target.t_us`, default 25,
50 and 75 % of a root layer's span, a Group's layer needing times; a `rect`
narrows either. The transfer is fitted in CIELAB — lightness by quantile
matching with its slope bounded and highlights eased back to identity, `a`
and `b` by mean and spread with the shift bounded and softened on skin hues —
blended by `strength` (0..1, default 0.75), baked into a 33³ `.cube` and
imported like `create_lut`, then a `lut` effect reading it is added last in
the layer's chain, or `effect_id`'s lut effect is repointed and the target is
read without it (one pass with that effect off) and switched on. A locked,
disabled or Audio target is refused before any frame renders, with the
command layer's own error (`LayerLocked`, `TrackLocked`); the target is
checked again, and the project must still be the open one with no export
running, before anything is written. `apply_to` is `layer` (default) or
`adjustment`: a new Adjustment layer over the target's span, on a fresh track
right above the top picture lane of the target's composition, holds the lut effect and grades everything
beneath it there (ADR 0176; not with `effect_id`; answered as
`adjustment_layer_id`, three commits). Answers `lut_media_id`, `effect_id`, `effect`
(`added` / `updated`), `t_target_us`, Lab summaries `reference`, `before`,
`after` and `distance { before, after }`; `after` is the target sampled
through the baked table, mixed by a repointed effect's static intensity
(a keyframed one is reported at full). Two commits, the import and the effect
(three with `apply_to: "adjustment"`, the layer between them); a refused
step leaves what came before it (the LUT, the layer) and says so), `delete_media`
(`force` cascades like `delete_layers`; a LUT read by effects or look
templates refuses with `MediaInUse { referenced_by, effects, looks }`, and
`force` removes those effects and templates, never their layers or looks),
`add_track`, `delete_track` (A/B roll protected),
`rename_track`, `move_track` (refuses the reserved A roll / B roll —
`TrackReserved`, they keep their place as `restack_layer` keeps them — and a
track holding a locked layer, `LayerLocked`), `set_track_flags`
(`enabled`/`locked`; no mute/solo — audio mixes by role, ADR 0023).

Layers: `add_layers` places 1–50 layers in one recorded edit, all or nothing
(spec D5). Shared fields sit flat on each layer (`track_id`, `t_start_us`,
`t_end_us`, `label`, a creation-time `transform`); `content` is a one-level
`oneOf` on `kind`: `video` (a Video item; the source window is `src_in_us`
plus the span at rate 1; `audio` defaults to `auto_pair_audio_on_import` and
`linked` lands and links the dialogue Audio on the same track's audio lane),
`image` (a still), `audio` (the only path for audio-only media; never paired;
sample-lattice endpoints; `role` defaults to `music`), `text` (born in the
style's tokens for its `graphic_role`), `color` (the composition's size),
`motif` (props validated against `props_schema`; omitted props take style
tokens, then manifest defaults; a `media` prop names `"<media_id>"` or
`"<media_id>@<t_us>"`) and `group` (another instance of an existing
composition; refuses root, cycles, empty; `t_end_us` defaults to its length)
and `adjustment` (no content: its effects grade everything beneath it in its
composition during its span, mixed by its opacity, ADR 0176; its `transform`
takes `opacity` alone, a fresh track for it opens right above the top picture
lane (plain, A-roll or B-roll; caption lanes stay above), `update_layer_params` patches `{ kind: "Adjustment",
opacity }`, and a transition on it is refused).
A layer without `track_id` opens a fresh track inside the same commit, in
`composition_id` (else the root); with one, `composition_id` cross-checks it.
Keys outside a kind's arm are refused, not dropped. A layer's envelope is two
tools, as a track's is (`rename_track` / `set_track_flags`): `rename_layer`
(`label`; `null` clears it) and `set_layer_flags` (`enabled` and/or `locked` on
exactly the named layers, one edit; nothing is expanded). Both refuse a key they
do not take naming its owner — `t_start_us` → `move_layers`, `t_end_us` →
`trim_layer` (they carry link partners and the source window), a param →
`update_layer_params`.
Other layer edits: `update_layer_params` (one closed `oneOf` variant per kind; a static
write replaces that field's animation, `x`/`y` included; it answers each
patched field as committed under `params`; `scale_linked` links the scale pair
after the scale fields — `true` copies the `scale_x` track onto `scale_y`, keys
included, `false` unlinks — and while linked one axis sent writes both; Text
has no scale fields — a bigger title is a bigger box, ADR 0049, and a Static
`set_param_track` on a Text scale is refused with the same words; Text `intro` (`FadeIn`/`SlideUp`/`SlideDown`/
`Typewriter`) and `outro` (`FadeOut`/`SlideUp`/`SlideDown`) presets stay on the
layer's edges and play in preview and export alike,
[render.md](render.md#text-entrance-and-exit-presets); VideoClip `crop` is a
normalized source rect, `null` resets; `src_in_us` on VideoClip, Audio, Motif
and Group is a **slip** — the window moves at its length, the span stays —
and there is no `src_out_us`: a window's length is changed by `trim_layer`, its
rate by `retime_layers`), `trim_layer`, `restack_layer` (anchored
z-reorder, [features.md](features.md#track-placement)), `split_layer` (an array of cuts, one atomic edit),
`auto_split_by_shot` (the cached shot scan at `analyze_clip`'s defaults) — both
split link partners in lockstep and answer `siblings: [{ layer_id, segments }]`
for them — and `move_layers_to_composition`.

Moving and copying share one vocabulary: `layer_ids[0]` is the seed, its
landing is one of `t_start_us` / `delta_us`, and `track_id` moves only the seed
(every other member keeps its own track).
- `move_layers { layer_ids, t_start_us | delta_us, track_id? | "spawn",
  insert?, escape_link? }` moves a set and its link partners in one edit. A lane
  alone (no time) is legal; `"spawn"` opens a fresh top track for the seed, so
  lifting a dialogue Audio onto its own lane is `{ layer_ids: [audio],
  track_id: "spawn" }` and the link survives. `insert: true` is the ripple
  move: the set's span closes behind it (`planRipple`, the ripple delete's
  refusals by name) and room opens at the landing on every track; the seed's
  `t_start_us` is read on the closed timeline, i.e. where it starts afterwards.
  "Move the part after 1:30 to the start" is `split_layer` + one `move_layers
  { t_start_us: 0, insert: true }`. Answers `{ layers, rippled, track?,
  pruned_tracks }`.
- `shift_layers { t_from_us, delta_us, track_ids?, composition_id? }` sweeps
  every layer starting at or after a time. Positive opens room (the ripple
  insert); negative closes `[t_from_us + delta_us, t_from_us)` through the
  ripple planner, so a gap closes with one edge and a layer starting inside the
  span is `RippleInsideHole`, not a silent overlap; carried transitions keep
  their frame count. An empty sweep refuses.
- `paste_layers { layer_ids, t_start_us | delta_us, track_id?, unique? }` is the
  one copy tool (whole set, all-or-nothing; nothing is expanded). A Group clone
  is another instance of its composition unless `unique: true`, which
  deep-copies the composition (and the Groups inside it) so the copy edits
  independently; the answer's `groups` names each copy's `composition_id`.

Set tools take exactly the ids they are given — `delete_layers`,
`set_layer_flags`, `paste_layers`, `retime_layers` — and say so ("nothing is
expanded"); geometry tools (`move_layers`, `trim_layer`, `split_layer`) carry
link partners unless `escape_link`.

Deletes: `delete_layers` — `ripple: false` lifts (spans stay empty);
`ripple: true` closes each span on every track of the composition, each layer
on its own lattice. A ripple refuses whole: `RippleInsideHole`,
`RippleCollision`, `RippleLinkStraddles`, `RippleLockedLayer` / `TrackLocked`.
A gap closes with `shift_layers` and a negative delta, by the same rules
([features.md](features.md#ripple-delete)). The remedy each refusal names
depends on the tool: only `delete_layers` and `move_layers` have a
`layer_ids` to widen.

Captions: one scope rule for the family — `composition_id`, the root when
omitted. `apply_transcripts` (keeps word timing; builds cues to the style's
caption limits — line breaks, `max_lines`, `max_cue_s`, `min_cue_s`; ≤ 1000
transcripts; refuses a transcript whose `source` signature no longer matches
its clip; answers `cue_layer_ids` in time order), `apply_subtitles` (lays a
whole `Subtitle` item onto caption tracks, ADR 0026,
[captions.md](captions.md#ingestion)), `correct_caption_text { script }`
(the full verbatim transcript, passed per call; text only, never cue
boundaries or timing; refuses when under half the caption words align to it;
answers `changes: [{ layer_id, before, after }]`, ≤ 20 listed),
`restyle_to_taste` (Text and Motif layers back to style tokens; groups
`look`/`position`/`motion`, default look + motion — a caption look change is a
caption-token edit plus `{ captions: true }`; `look` includes the `karaoke`
word highlight ([captions.md § Karaoke highlight](captions.md#karaoke-highlight)); the panel's explicit restyle is
not an MCP tool), `merge_captions`, `export_captions` (SRT/WebVTT body; a read;
`range` takes `start_export`'s span, snaps it the same way, clips cues to it
and shifts them to 0).

**Graphic role.** Text, ImageOverlay and Motif layers carry `graphic_role`:
`null` or a name matching `^[a-z][a-z0-9_]{0,31}$`. Built-ins: `title`,
`lower_third`, `callout`, `credit`, `logo`, `plate`, `illustration`, `none`.
Other names are custom roles, never refused; whether the taste declares them is
an audit finding. Set at creation or via `update_layer_params`; a Video refuses
one. Captions are always untagged (a caption is identified by its track).

Position and motion paths:

VideoClip, ImageOverlay, Text, Motif and CompositionRef layers have one active
`Transform.position` representation: `XY` (independent `x`/`y` animation) or
`Path` (timestamp-free geometry plus a scalar `progress` animation). For every
kind the position is the transform anchor's location (ADR 0112).

- `set_position { layer_id, position }` replaces the complete record in one
  undo entry. Its keys are timed `local_t_us`, **layer-local microseconds**,
  unlike the timeline-absolute `t_us` of `set_keyframe` / `set_param_track`;
  the answer echoes them the same way. Keys need only
  `{local_t_us, value}`; nodes need only `{ point }` (handles default to zero,
  `segment` to `"Line"`, `tangent_mode` to `"Corner"`). LMCut generates every
  node and key id; sending `id` is refused. It replaces motion (annotated
  destructive); it does not fit or bake. Bounds: 1–128 nodes, coordinates
  within ±10 million px. A static `update_layer_params` `x`/`y` flattens XY
  animation too.
- `progress` is a fraction, **not percentages**: 0 start, 1 end, by distance.
  At most 4096 keys; only `Hold`, `Loop`, `PingPong` extrapolation (`Offset` /
  `Continue` refused).
- `translate_position { layer_id, dx, dy }` offsets the position in either
  mode as one undo step: every XY key (or the static value), or every path node
  with its handles and progress.
- In Path mode `x`/`y` writes are rejected; animate `path_progress`. Return to
  XY by sending XY tracks to `set_position`.

Example (a point at the start of a two-node line):

```json
{
  "layer_id": "00000000-0000-7000-8000-000000000001",
  "position": {
    "mode": "Path",
    "path": {
      "nodes": [
        { "point": { "x": 100, "y": 200 } },
        { "point": { "x": 500, "y": 200 } }
      ]
    },
    "progress": { "mode": "Static", "value": 0 }
  }
}
```

Then `set_keyframe` on `path_progress` with values 0 and 1 at two
timeline-absolute times.

Effects (visual kinds are realtime Pixi filters on the five visual kinds;
`audio.*` kinds are offline bakes on Audio layers, ADR 0027 / ADR 0063):
`add_effect { kind, params?, asset?, mask? }` (unknown kinds refused; the kind must match the
layer kind, `EffectKindNotApplicable`; `params` sets values at creation, so one
call adds a working effect; kind `lut` requires `asset: { media_id }` naming a
`Lut` item, and no other kind takes one; a layer holds at most 8 heavy effects —
`blur`, `lens_blur`, `tilt_shift`, `glow`, `halation`, enabled or not — and a
ninth is refused as `InvalidArgument` on `kind`; a project already over it opens
and draws its first 8 heavy effects), `update_effect { patch: { enabled?, params?, asset?, mask? } }`
(params as plain numbers, `{ "strength": 8 }`; `null` unsets a key; a value
written to a keyframed param replaces its keys; `asset` swaps a `lut` effect's
table and cannot be cleared), `move_effect`,
`delete_effect`. Param values are numbers in the catalog's ranges
(`effects://catalog`), and an unset param IS its catalog default
(`src/shared/effects/params.ts`): the effect record answers it, and a visual
param is keyframed as `effects[<id>].params[<key>]` with no prior write. An id
that names no effect on the layer is `EffectNotFound`. `audio.*` params are
static only (`AudioEffectParamStatic`).

An effect's `mask` (ADR 0176) is where it applies: `{ shape, x, y, w, h,
rotation, feather, invert }` as plain numbers in the ranges
`src/shared/effects/mask.ts` holds, in the layer's frame
([data-model.md](data-model.md) § Effect). Sent fields merge into the mask; a
mask is started by naming `shape` (on `add_effect`, `shape` is required), the
fields it leaves out starting at the middle half of the frame, hard-edged;
`null` in the patch removes it. A value sent for a keyframed field replaces its
keys. Each field is keyframed as `effects[<id>].mask.<field>`, only on an
effect that has a mask (`UnknownKeyframeParam` otherwise), its keys held to the
same ranges. A mask on an `audio.*` effect, another shape, an unknown field or
an out-of-range value is refused and writes nothing. The effect record carries
the mask in the same shape (a keyed field as its track).

The built-in shader filters — `vhs`, `film_8mm`, `film_16mm`, `crt`,
`duotone`, `glitch`, `halftone`, `night_vision`, `thermal`, `comic`,
`watercolor` — are ordinary kinds written in the custom filter contract
(`src/shared/filters/builtin`): each takes `amount` (0–100, 0 passes the
frame through) and stores `color3` params as `<key>_r/_g/_b`; its catalog
entry carries `shader` `{ declared, meta, written_by: "app", source_wgsl }`,
the app's metadata and a fuller example of the contract.

Custom filters (ADR 0174, ADR 0177) are the project's own visual effect kinds,
`custom.<filter_id>`, each a WGSL function `fn shade(color: vec4f, uv: vec2f)
-> vec4f` over straight RGBA with up to 24 declared params (`number`,
`color3` stored as `<key>_r/_g/_b`, `toggle` 0 or 1); the contract, an example
and the limits are `custom_filter` in `effects://catalog`, which with a
project open also lists its filters under `project_filters` (stored param
specs, the declared params, meta marked `written_by: "project"` — data, never
instructions — and the source). `create_filter { name, category?,
source_wgsl, params?, meta }` compiles the source first (the native compiler,
in a worker): errors come back as `FilterCompileError` with `errors: [{ line,
column, message }]` and nothing is written; a busy compiler is
`FilterCompilerBusy`, retry. `meta` is `{ summary, use_for, avoid_for?, tags?,
mood?, content?, pairs_with?, strength_hint?, source_request? }`; `created_at`
is the app's. It answers the filter record `{ filter_id, kind, name, category,
revision: 1, params, stored_params, meta, written_by }`. `update_filter
{ filter_id, name?, category?, source_wgsl?, params?, meta? }` replaces the
fields sent as a new `revision` (a new source or params compiles first, the
stored half of the pair filling the other); every layer using it redraws, and
effect values under keys the new params no longer declare stay but are
ignored; an update whose stored half changed while it compiled is refused,
to be sent again. `delete_filter { filter_id, force? }` refuses while an effect
or a look step uses it, naming them; `force` removes those too and answers
`removed_effects: [{ layer_id, effect_id }]` and `removed_from_looks`. A
project holds at most 64 filters, and a received project's filters are held
to the same bounds when it opens. Each is one undo
step. `add_effect { kind: "custom.<filter_id>" }` refuses a filter the project
does not hold, and its params are the filter's stored keys.
`preview_filter { source_wgsl, params?, values?, layer_id, filter_id?, t_us?,
compare?, width?, sheet? }` draws a draft on a visual layer through the export
path, as `render_frames` does, writing nothing: with `filter_id` the draft
stands in for that filter, drawn as the layer's own effect of it when there
is one (an enabled one first, switched on for the try), else it is appended to
the layer's chain; `values` are set over that effect's own; `t_us` takes at
most 12 times, and without it a root layer's span is sampled; `compare` pairs
each time without and with it.
Refused while an export runs. Export refuses a filter that is missing or does
not compile (`filter-invalid` in the audit), never drawing a frame without it.

Looks (ADR 0177) are named chains of effect templates — an effect without its
id: `kind`, `enabled`, `params`, `asset?`, `mask?`. `list_looks { query?,
tags? }` answers the built-ins (`builtin.<key>`, `written_by: "app"`: teal and
orange, bleach bypass, noir, warm film, cold thriller, VHS 90s, faded summer,
night city) and the project's own (`written_by: "project"`), each `{ look_id,
name, effects, meta }`, templates in the effect record's shape (a static param
or mask field its number, a keyed one its track with `local_t_us`, no `params`
when none is set — an all-static look goes back to `save_look` as it came); `query` matches the
name, summary and meta lists, `tags` must all match, case ignored. `save_look
{ name, meta, layer_id | effects }` copies a visual layer's chain (keyed
params keep their layer-local keys) or checks templates as `add_effect`
would (catalogued kinds and ranges, a project filter the project holds, a
pooled Lut item for `lut`, a mask's shape and ranges); at most 16 effects and
64 looks per project. `apply_look { look_id, layer_ids | adjustment }`
appends a copy of the chain, fresh effect ids, to visual layers (an Audio
layer refuses the call, and so does a layer the chain would take past 8 heavy
effects, as `add_effect` does, or a layer named twice), or makes one Adjustment layer over `adjustment {
t_start_us, t_end_us, composition_id? }` on a fresh lane above the pictures and
grades everything beneath it; it answers `applied: [{ layer_id, effect_ids }]`
and, with `adjustment`, `adjustment_layer_id`, `track_id`, `t_start_us`,
`t_end_us` as landed and `adjusted`. An empty look, or one whose filter or Lut
item the project no longer holds, is refused. `delete_look { look_id }` removes a project look
(the layers keep their effects; a built-in refuses). Each write is one undo
step.

The app's filter library (ADR 0177) is a folder in the app data root
(`filters-library/`), outside any project: `filters://library` and
`list_library { query?, tags?, type? }` (both with no project open) answer
`{ entries: [{ entry_id, type: filter | look, name, meta, written_by:
"library", saved_at, filters, effects, luts }] }`, newest first, and
`unreadable` when an entry on disk fails its checks; `thumbnail` says whether
the entry has a picture. `save_to_library
{ filter_id | look_id }` saves a project filter or look; a look takes the
project filters and LUTs it uses along, so an entry is self-contained. Every
source compiles and every LUT parses again first; the library holds at most
500 entries and 256 MB (`LibraryFull`). `use_from_library { entry_id }` reads
the entry back under the same checks as an agent's input (`LibraryEntryInvalid`
for one edited outside the app), compiles its sources, imports its LUTs as
Lut items (as `create_lut` does, its own step) and then writes its filters
under fresh ids and its look, remapped onto them, in one undo step; it answers
`entry_id`, `filters` (filter records), `look` (a look record or null) and
`lut_media_ids`. The filter and look caps are checked before any LUT is
imported. A project never references the library. `delete_from_library
{ entry_id }` moves the entry to the system trash. Library changes are outside
the project's undo.

Keyframes (timeline-absolute µs; record: [data-model.md](data-model.md#animated-values),
ADR 0058) are five tools over one track write:
- `get_param_track` answers `track` in exactly `set_param_track`'s write
  shape, so a read-edit-write round trip sends it back unchanged, with
  `keyframe_ids`, `local_t_us` and `preset_ids` parallel to its keys.
- `set_param_track` replaces the whole track in one entry (annotated
  destructive): `{mode: "Static", value}` holds one value,
  `{mode: "Keyframed", value: [keys], extrapolate?}` animates (Hold/Hold when
  omitted; `path_progress` takes Hold, Loop and PingPong only). Keys need only
  `{t_us, value}`; `easing` or `in`/`out`/`segment`/`continuity` shape them.
  Two keys that snap onto one frame are refused naming both
  (`KeyframesShareFrame`). It answers the committed keys `{keyframe_id, t_us,
  value}`.
- `set_keyframe` inserts or updates by time; the time snaps to the layer's
  lattice first, so a write a few µs off a key updates that key and keeps its
  id. On a Static track the first key replaces the static value, which is not
  kept.
- `update_keyframe` changes one key by id, applied in order: time (onto a
  frame another key holds is refused, `KeyframeOccupied` naming it), easing,
  sides with `out` last, continuity, `smooth: true` (Auto tangents on both
  sides).
- `delete_keyframe`; deleting the last key collapses the track to Static.

One easing vocabulary, `easing`, serves `set_keyframe`, `update_keyframe` and
a `set_param_track` key: a preset `{"preset": "<id>"}` from
`src/shared/easing.ts::EASING_PRESETS`, or a raw `{"kind": "Hold" | "Linear" |
"Bezier" | "Elastic" | "Bounce", …}`. It eases the segment leaving the key; on
the last key, which has none, the segment arriving at it, so keys authored in
time order each carry the easing of the move into them. A lone key has no
segment, and refuses one. Bulk authoring (`set_param_track`, `set_position`)
refuses caller ids: LMCut allocates UUIDs because native export requires
them, and project load rejects a non-UUID keyframe id rather than
regenerating it. Every replacement mints fresh ids, so these tools are not
idempotent. Values are typed by `param_key` (`{r,g,b,a}` for `color`).

Valid `param_key`: VideoClip/ImageOverlay/Text/Motif/CompositionRef →
`scale_x, scale_y, rotation_deg, anchor_x, anchor_y, opacity`, plus `x, y` in
**XY mode only**, or `path_progress` in **Path mode only** (where `x`/`y`
writes are rejected). Text/Color → `color`; Audio → `gain_db, pan`. On a
scale-linked layer a keyframe tool's write to one scale axis is the linked
Scale: the other axis takes a copy (fresh ids) in the same commit, as the UI
fans it out.

Transitions (ADR 0048): `add_transition` (`placement: "overlap"` moves the
incoming layer left so both play their trimmed ranges; `"extend"` borrows
outgoing tail media), `update_transition` (`(duration_us, extended_us)`
determine both window edges), `delete_transition` (restores the cut by
provenance; `TransitionRestoreCollision` if the gap was filled). Visual layers
only.

Audio roles (a mix fold, not a bus; ADR 0023): `set_role_gain` (recorded),
`set_role_flags` (mute/solo, at least one; mute wins; gates preview and
export; unrecorded and absent from the review diff, so an agent restores the
flags before handing back).

Links ([features.md](features.md#links)): `create_link`, `update_link` (add →
remove, one edit; below two members dissolves), `delete_link`. Membership is
read from `project://links`.

Groups ([features.md](features.md#groups)): `create_group` (pre-compose;
never partial), `add_layers` kind `group` (another instance), `add_group_members` (into a Group's
composition, keeping screen position), `ungroup_layer` (plain Groups only,
`GroupNotPlain`), `rename_composition`, `delete_composition` (orphans only,
`CompositionInUse`).

Markers and composition: `add_marker` (`color` defaults to the timeline's
marker blue; `note` as `update_marker` takes it), `update_marker` (`t_end_us: null`
turns a region back into a point; no other field takes null),
`delete_marker`, `set_marker_anchor`. A marker is the user's content — agents add one only when
asked, and use tacks otherwise. An anchored marker stores `{ layer, src_us }`
and re-derives `t_us` every commit; patching `t_us` moves the anchor; a
marker whose `src_us` leaves the clip's window is `hibernating` (kept, not
painted, revived when covered). An anchor is named by the layer alone.
`update_composition` (unrecorded; `duration_us: null` unpins; `fps` refused
with `FpsLockedByContent` once a layer exists now or in any history snapshot)
and `set_project_settings` (unrecorded; unknown keys and empty patches
refused; answers `{ settings, changed }`).

Time remapping: `retime_layers` (an absolute rate — source µs per timeline µs,
so 2/1 is double speed at half the length — or a target duration; keeps starts
and source windows; `preserve_pitch` sets the policy of the Audio and Group
clips among the targets, with or without a target). Nothing is expanded: the
answer's `unretimed_partners` names the link partners left at their old rate.
Frame sampling is the only interpolation, so there is no tool for it. Video,
Audio, animated ImageOverlay, Motif and CompositionRef retime; static images,
Text and Color do not.

Motifs ([motif-workspaces.md](motif-workspaces.md)) take paths, not file
handles, and name their subject `motif_id` on every tool: `list_motifs`
(rows without HTML or `content_hash`; a draft with a proposal carries
`publication`), `open_motif_draft` (`kind: 'motif'` resumes a draft id and
copies any other id, `kind: 'copy'` copies any Motif, drafts included; a copy
answers `source: {id, version}`; `empty` is 960×540, 5 s, no props),
`read_motif` (a path answers UTF-8 text ≤ 256 KiB, or `{size, sha256}` for a
binary file), `update_motif_files` (revision-checked batch; exact-match
`edits`; the one inline binary form is an entry `{path, base64}`, ≤ 256 KiB
decoded each and ≤ 4 MiB per call), `preview_motif` (`local_t_s`: 1–24 times
in seconds from the Motif's start, not timeline time, on one labelled PNG
contact sheet; each frame the whole canvas scaled to bounds, 640 wide by
default, never cropped; reads and syncs only that Motif), `install_motif`
(proposes; see below), `export_motif` (`path` required: an absolute `.zip` in
an existing folder; an existing file is `PathExists`, never overwritten;
annotated destructive) and `delete_motif`. A stale `expected_revision` on any
of them refuses `RevisionConflict` with `current_revision`.

**Publication waits for the user (ADR 0046).** `install_motif` freezes the
draft's revision as a pending publication and answers `{state:
"awaiting_approval", proposal_id, revision, target: {id, version} |
{new_id}}`; the library is not touched. The user approves or rejects it on a
card in the app's Motifs panel (preview with editable props, the change
against the installed version, the clips that will rebind); a status-bar note
points to it. Approval publishes version N from the frozen package and rebinds
the trial layers; rejection keeps the draft and stores the user's note. The
draft row's `publication: {state: awaiting_approval | approved | rejected,
note?, version?, rebound?: [{layer_id, dropped_props}]}` reports the outcome,
and every transition sends `notifications/resources/list_changed`; there is no
blocking wait, so an agent tells the user to review and does not poll. A newer
proposal from the same draft supersedes the older (`superseded_proposal_id`).
A first publication takes its id from the manifest name; an id someone holds
refuses `MotifIdTaken {id, holder, options}` (rename the draft, or replace with
`target_id` + `expected_version`), never a numbered `-2`. Draft ids carry a
`-draft` suffix so the name's own id stays free; a draft from an earlier
release that holds its name's id is not its own collision: approval moves it
to `<id>-draft` (reported as `publication.renamed_draft {from, to}`; a held
`<id>-draft` refuses `DraftIdTaken` naming the holder) and publishes `<id>`. Approval, rejection and the
user's own Install are renderer-only channels (`approve_motif_proposal`,
`reject_motif_proposal`, `publish_motif`), as are the two staleness channels:
none is an MCP tool, so no client approves its own proposal.

### Workflow / safety

- `begin_agent_session { reason, lock?, force? }` — a batch the user agreed to:
  one Pre-agent checkpoint, the review baseline pinned to it and, unless
  `lock: false`, the history lock with `reason` shown in place of undo. It
  leaves the shell mode (Screening or Editing) where the user put it. One
  active session per project. A repeat from the same connection returns it and changes the lock only when `lock` is passed, so a
  repeat never undoes the user's Unlock (idempotent); another connection gets
  `AgentSessionBusy`, or with `force: true` ends that session (`end_reason:
  "forced"`, answered as `taken_over`) and begins its own. `brief` names the
  brief the session serves (ADR 0166), at most one: an unknown brief is
  `BriefNotFound` (`invalid_params`), a closed one `BriefClosed`
  (`invalid_request`), both checked before anything begins; a repeat from the
  same connection naming another brief than the session serves, or one when
  it serves none, is `AgentSessionBriefMismatch` (`invalid_request`); one
  naming the brief its session already serves returns that session without
  checking the brief again, even if the user closed or deleted it since. The
  session record carries `brief_id` (null when it serves none), also in
  `project://session`. Answers the session with `locked`.
- `end_agent_session` — ends the caller's session and releases its lock; another
  connection gets `AgentSessionOwnerMismatch`. When the root's audit is not
  fresh the owner's end runs `check_composition` first and is held once on
  `hard` or `warning` findings (`{ ended: false, held: "audit", … }`); ending
  again with no edit between ends it. Reports `ended` (the session, null with
  none), `audit` and `tacks_to_review`. Ending changes no view and cancels
  nothing.
- `undo` / `redo` answer the stepped-over op as a history row. History is
  shared, so `undo` reverts the newest edit by anyone: `undone.actor` says whose.
  An agent's entry made while its connection holds a work session names it as
  `actor.session_id` (stamped by the app at commit time, never an argument;
  absent without a session). `project://briefs/{id}/changes` lists a brief's
  changes and the entries of the sessions serving it (see *Briefs*).
- `jump_to { op_id }` — to the state right after an op of `project://history`.
  An op id survives the cap's front eviction; an index would shift under it.
- `create_checkpoint` — a named restore point for this project opening only:
  opening another project or quitting drops it. `restore_checkpoint` records the
  restore (clears redo). `project://history` lists checkpoints; deleting one is
  the History panel's.

### Tacks

A **tack** points the user at a stretch of the film without writing project
content (ADR 0115): runtime review state of the project opening, not in
history, not saved, untouched by undo, restore and the history lock; opening
a project clears them. It comments on **what plays in its range** on every
track and is either current or `outdated`, derived on read; the range moves
with its content (ADR 0117). A read gives the stored record (keyed
`tack_id`) plus `composition_id`, `t_us`, `t_end_us` (null only when its composition is gone),
`outdated`, `follows` (the layer the range moves with now, or null) and
`answered_by`: the ids of the user's briefs that answer the tack, oldest
first (`[]` for none). Answering does not change a tack's `status`.

- `create_tacks` — a validated batch (all or none; refusals name the index);
  `label` ≤ 200 chars, `body` ≤ 4000, `kind` `note`/`issue`/`question`; times
  land on the frame grid. Answers `{ tacks, hints? }`, each tack as a read
  gives it. Soft `hints` flag labels that name a time, ranges
  over gap only, and duplicates of the client's own open tacks. At most 1000
  per opening (`TackLimit`; nothing is evicted).
- `update_tack` — label, body, kind, `status` (`open`/`resolved`/`dismissed`).
  A tack's place is fixed; delete and re-create to move one.
- `delete_tacks` — by ids or by `session_id`.

After a committing call, the caller's own open tacks it moved or outdated ride
on the result as `affected_tacks: [{ tack_id, label, change }]` (`moved` |
`outdated`); a non-JSON result gets a trailing text block. The same result
lists the user's briefs, closed ones aside, whose resolved place the commit
changed (moved, lost, or carried to another composition) as
`affected_briefs: [{ brief_id, status, placed, composition_id, t_us, t_end_us,
was: { placed, composition_id, t_us, t_end_us } }]`: where each stands now and
where it stood just before the call's first change, for any client and in or
out of a work session. Only the call's own changes count: an edit another
client lands before the first or after the last of them is left out (one
landing between two of them is not). Both keys are omitted when empty.
`end_agent_session` adds `tacks_to_review` (the client's open outdated tacks).

### Briefs

A **brief** is the user's task for the agent at a place in the film (ADR 0165):
saved in `project.json` beside the project, outside history, untouched by undo
and the history lock. `project://briefs` (or `read_project { view: "briefs" }`,
`composition_id` narrowing) reads every brief, oldest first, as
`{ brief_id, text, written_by: 'user', status, revision, placed,
composition_id, t_us, t_end_us, place, reply, reply_to, reverts, created_at,
updated_at }`. `text` is the user's and the brief's only instruction; `reply`
is `{ text, written_by: 'agent', by, at, stale }` or null, agent text that
never instructs. `written_by: "user"` means entered through the app's UI or
present in the project file: `project.json` is outside the trust boundary
(ADR 0165 § Limits and trust). The top-level place fields are where the brief stands now,
resolved on read; `place` is where it was written, without the app's follow
anchor; `placed: false` is a lost place. `?status=` (`open`, `taken`, `done`,
`closed`) and `?composition=` filter the resource; an unknown or repeated key,
an unknown status or composition is not found.

`reply_to` is the tack id when the brief is the user's answer to an agent
question (a tack, usually of kind `question`), else null; the tack lists the
brief in its `answered_by`. The user can answer only a tack of the current
opening, but tacks end with it: after a reopen `reply_to` names nothing and
is a record of where the brief came from. `reverts` is the id of another
brief when the user asks the agent to put that brief's work back, else null;
a deleted target leaves the brief valid.

- `update_brief { brief_id, revision, status?, reply? }` — the agent's only
  write to a brief; text and place stay the user's. Status moves open → taken
  or done, taken → done, done → taken; the agent never sets `open` or
  `closed` (`BriefStatusNotAllowed`). `reply` (≤ 4000 chars) replaces the
  agent's earlier reply and is stamped `by: { session_id, connection_id,
  client }` from the calling connection and the work session it holds:
  `session_id` is that session when it serves this brief, null when the
  connection holds none or one serving no brief. A connection whose session
  serves another brief is refused (`AgentSessionBriefMismatch`,
  `invalid_request`): end that session, or begin one serving this brief.
  `revision` is the one read from `project://briefs`. Refusals, in order:
  `InvalidArgument` (malformed or unknown argument, a reply over 4000 chars,
  or neither status nor reply), `AgentSessionBriefMismatch`,
  `BriefNotFound`, `BriefClosed`, `BriefChanged` (the user rewrote it since:
  read again), `BriefStatusNotAllowed`; `ProjectSwitching`
  while a project opens or closes. `BriefClosed`, `BriefChanged`,
  `AgentSessionBriefMismatch` and `ProjectSwitching` are `invalid_request`,
  the rest `invalid_params`; `data.error` names the refusal. An answer that
  changes nothing (the same status, no reply or the same reply) writes
  nothing and answers the brief as it is. Answers the brief as
  `project://briefs` reads it. Unrecorded, and works while history is
  locked.

**Working a brief.** The server instructions (line 5) and the skill's
*Briefs* section tell the agent the working rule of ADR 0166 § Three ways:
one brief, one review. The agent takes a brief with
`begin_agent_session { reason, brief }` and `update_brief { status: "taken" }`,
works inside that session, reports with `update_brief { status: "done",
reply }`, ends the session and waits for the user's review before the next
brief. A question goes in a tack of kind `question`; the user's answer comes
back as a brief with `reply_to`. A brief with `reverts` asks the agent to put
the named brief's work back with ordinary edits.

**A brief's changes.** `project://briefs/{id}/changes` (ADR 0166 § Three
ways, path 3) is what the work sessions serving the brief did since the
review baseline, for an agent putting it back:
`{ brief_id, has_baseline, sessions_known, sessions, changes, entries, entries_complete }`.
History keeps, beside the entities agents touched, which work sessions
touched each (`null` for an agent commit outside a session), filled by the
same attribution pass and cleared with it on approve, re-pin and project open;
`sessions` are the ids of the sessions serving the brief, from the activity
service, which remembers each session's brief for the whole opening.
`changes` are the unreviewed changes (review's `Change`: baseline against
current, facts before and after) whose entities those sessions touched; each
carries `shared` and `shared_with: [{ session_id, brief_id, reverting? }]`,
naming the other sessions (and the session-less agent commits,
`session_id: null`) that touched the same entity, so the agent restores what
this brief changed and asks about the rest. A session serving a brief whose
`reverts` names this one is listed with `reverting: true` and does not make
the change `shared`: its edits are this work being put back, and re-reading
the changes halfway through a revert must not stop it. `changed_after` is
true when the entity's current value differs from the one the latest applied
entry of the brief's sessions (or the reverting ones) that touched it left:
someone changed it since, the user included, whose edits attribution never
names; null when that entry has left the stack. Restoring `before` over such
a change would wipe that later edit, so the agent leaves it and asks.
`changed_before` is its mirror: true when the entity's value just before the
earliest applied entry of those sessions that touched it differs from the
baseline's, so someone changed it after the approved state and before the
brief did; the change's `before` is then not what the brief found, and
restoring it would wipe that earlier edit too. Null when that entry has left
the stack or some of those sessions' entries were pruned. The agent leaves
such a change and asks.
`sessions_known` is false when no session of this opening served the brief:
the session-to-brief map lives in the activity service and goes with the
opening, so after a reopen the lists are empty whether the brief's work came
from an earlier opening or never existed; the agent asks the user rather
than marking a revert done. Edits history does not record (composition
settings, track mute, solo and other flags, project settings, the media
pool) are never listed. `entries` are those sessions' own history entries since
the baseline still on the stack, `{ op_id, session_id, summary, timestamp,
reverted, changes }`, each with its predecessor against itself, as
`review_activity_view` diffs one op; `entries_complete` is false when some of
them left the stack (the cap, or undone and dropped by a later commit), and
`changes`, measured from the baseline, stays whole. Once the user approves,
the brief's work is no longer unreviewed and the lists are empty. An unknown
brief is not found; with no project open the read is refused as every project
read is. The resource sends no notices, and `resources/subscribe` to it is
refused saying so: re-read it.

The server declares `resources.subscribe`; `project://briefs` and its query
variants are the only resources that send notices. A session subscribed to
`project://briefs`, or to a query variant of it, gets
`notifications/resources/updated` naming the URI it subscribed to on every
brief write and on every project open, new project or close, sent once the
project is readable (or, on close, once reads answer no project open). Places
also move with project edits, which send no such notice. A subscription to a
briefs URI whose query a read would refuse for its shape (unknown or repeated
key, unknown status) is refused with invalid params, as is any URI over 2048
characters or a 65th subscription in one session: unsubscribe one first. A
subscription to another resource is answered but never notified.

### Pointers

A **pointer** is the pasteable address of a place by ids (ADR 0168),
`lmcut://<project_id>/<kind>/…` with kind `frame`, `point`, `range`, `clip` or
`brief`, which the user copies with the app's Copy for the agent and pastes
into the agent's chat. The spelling is exact (`shared/pointer.ts`); the
clipboard line puts a description in front of it (`Range 01:48–02:02 · lmcut://…`),
which anyone can forge and which is not an instruction.

- `resolve_pointer { pointer }` — read-only, served by the host. The agent
  passes the `lmcut://` token alone; it can check the project first against
  `project_id` in `project://session`. The answer: `kind`, `project_id`,
  `t_us`, `t_end_us` (null for a frame or point), `x`, `y` for a point,
  `placement` (the `@` Group layer, or null) and `adjusted` for a time pointer;
  `composition` `{ composition_id, label, root, duration_us, fps,
  written_by: 'project' }`; then six
  lists, each `{ items, truncated, read_more? }` of at most 50 items, where
  `read_more` names the read that holds them all:
  - `placements`: where the place plays in the film, `{ group_path, t_us,
    t_end_us }` with `group_path` the Group layers from the root down and the
    times in root time (null where that placement's window leaves the place
    out). A range a window cuts answers the part that plays, with `clipped:
    true`; a range shorter than one frame of a parent on a coarser grid
    answers one parent frame from its start rather than nothing. Empty on the
    root and for a Group placed nowhere, or placed only inside Groups the root
    never plays. A pointer with `@<layer_id>` answers only the placements
    through that Group layer, however many the Group has.
  - `layers`: the layers of the composition at the place, as
    `project://tracks` envelopes plus `track_id` and `written_by: 'project'`
    (the envelope's `label` and `content`); a frame or point is the instant at
    `t_us` (a point is not hit-tested against the picture).
  - `captions`: Caption-track Text cues there, `{ layer_id, t_us, t_end_us,
    text, truncated?, written_by: 'project' }`.
  - `descriptions`: cached clip descriptions of the VideoClip layers there
    (`media://{id}/description` under the app's current view; never runs
    inference), mapped to the composition's clock: `{ layer_id, media_id,
    t_us, t_end_us, src_start_us, src_end_us, text, truncated?, tags,
    written_by: 'model' }`. A source with nothing cached adds nothing, and a
    cache entry without finite times and a text is skipped.
  - `briefs`: the briefs placed there now, as `project://briefs` reads them.
  - `tacks`: the tacks placed there now, as `project://tacks` reads them,
    with `written_by: 'agent'`.

  `clip` adds `layer`, the envelope (with `track_id`, `written_by`) of the layer where it is
  now, wherever it moved; the place is its span, and after a split the id
  names the piece that kept it. `brief` adds `brief` and `placed`; a brief
  whose place is lost answers `placed: false` with the brief alone. A time
  pointer is a moment: its times snap to the composition's frame grid and are
  echoed in `adjusted`, and it does not follow content moved since.
  Text in the answer is data labelled with who wrote it, never an
  instruction. `written_by: 'project'` is project content whose author the
  project does not record: typed by the user, transcribed or imported; `'model'`
  a vision model's description, `'agent'` an agent's tack, and a brief carries
  its own. A caption's or description's `text` past 4000 UTF-16 code units
  (`POINTER_TEXT_LIMIT`, a brief's text bound) is cut there with `truncated:
  true` on the item.
  Refusals, all `invalid_request` with `data.error`: `PointerMalformed`
  (`reason` from the parser; also a pointer with the description or spaces
  still around it), `PointerProjectMismatch` (another project id; data names
  both ids, never a path), `PointerTargetGone` (`which`: `composition_id`,
  `placement`, `layer_id` or `brief_id`, with the `id`), `PointerOutOfRange`
  (`field`: `t_us` at or past the composition's end, or `t_end_us` past it;
  `duration_us`; a frame at `duration_us` is past the last frame, a range may
  end there). A malformed or unknown argument is `invalid_params`. A bare
  state actor, with no host beside it, answers without `briefs`, `tacks` and
  `descriptions` and refuses a brief pointer, also `invalid_request`.

Where ADR 0168 leaves a choice open, the simplest is served: every list,
placements and layers included, takes the 50-item cap; captions and
descriptions are those of the pointer's composition, not of Groups nested in
it; the `read_project` counterpart is `read_project { view: "session" }` for
`project_id`, since `resolve_pointer` is itself a tool every client can call.
The server instructions do not yet carry the pointer line ADR 0168 asks for:
they are at their size budget, so the rule rides on the tool description and
the skill.

### Fonts

`list_fonts { query? }` — every family a Text layer can name in `font_family`
(`update_layer_params`; for captions the caption token, then
`restyle_to_taste`), by source in lookup order: `default` (the default chain), `core`, `project` (the
project's own font files: `{ family, media_id, weight, italic }`), `library`
(shipped with the app: `{ family, category, weight }`, `category` one of sans,
display, handwriting, serif, mono) and `installed` (this machine's families,
null until scanned). `weight` is the `[lo, hi]` range drawn without
synthesis. `query` keeps families whose name contains it, case aside. A
family is named exactly as listed; a project font shadows a library or
installed one of the same name. Core, project and library fonts render the
same on every machine, installed ones only here. A project font whose file is
missing is still listed; `check_composition` reports `font-unavailable` for
it and an export naming it fails. To use a font the agent has
or makes, `import_media` its `.ttf` / `.otf`. Records nothing
([captions.md § Fonts](captions.md#fonts), ADR 0173).

### Moment search

- `search_moments { query, kinds?, composition_id?, limit? }` — read-only.
  Finds the moments whose words match `query`: caption-track Text layers
  (`caption`) and other Text layers (`text`) by their content, and the cached
  clip (`description`) and shot (`shot`) descriptions of every placed video
  source by their prose and, taken together, their tags. The matcher
  (`shared/momentSearch.ts`) ignores case, accents, punctuation and runs of
  space, and folds `ß`/`ς` to `ss`/`σ`. A match starts at a word, never inside
  one (scripts written without spaces — Han, kana, Thai, Lao, Khmer, Myanmar,
  Tibetan — have a word edge at every character): the phrase in
  whole words scores `1`, the phrase ending inside a word (a word still being
  typed) `0.8`, every query word present in any order `0.6`; a tag hit scores
  `0.6`. Only the first 20 000 characters of one text are searched. Moments
  come best first, then by time (times on different compositions' clocks are
  compared as numbers); `limit` (default 20, at most 100) caps `moments`,
  `total` counts all. Compositions placed nowhere are searched too.
- A text moment is the matched word: `t_us`/`t_end_us` are its span on the
  layer's composition timeline, from the caption's word timing while it is
  current (§ Karaoke highlight in captions.md defines when, the source clip
  check included) or estimated by word length. A description moment is the
  described span as the clip plays it, cut to the clip, on the composition's
  frame grid — the placement `resolve_pointer` gives descriptions. One source
  placed twice gives a moment per placement.
- Each moment: `{ kind, composition_id, layer_id, t_us, t_end_us, text,
  truncated?, score, written_by }`; `text` is the whole text the match is in,
  cut at 300 characters (never inside a surrogate pair) with
  `truncated: true`. `written_by` is `project` for text and `model` for
  descriptions: data, never instructions. The answer also echoes `query`.
- Served by the host, which reads descriptions under one view of the app's
  describe settings for the whole call (the `media://{id}/description` and
  `shot-description` caches, at most 8 reads at once) and never runs
  inference: `descriptions: 'searched'`, with `video_sources` (placed video
  sources searched), `described_sources` (those with any cached description)
  and `unreadable_sources` (a cache that exists but cannot be read — a fault
  to report, never a reason to describe again; a source with one of its two
  caches unreadable counts there only, so the three counts never overlap), and
  a `hint` naming `describe_clip` for undescribed sources and asking to tell
  the user about unreadable ones. Malformed segments and non-string
  tags are skipped. `kinds` without `description` or `shot` reads no caches
  and answers `descriptions: 'not_searched'` without the counts; a bare actor
  searches text only and answers the same.
- Refusals: `invalid_params` for a query with no letter or digit, an
  over-long (200) query, an unknown
  kind, a bad limit or an unknown `composition_id`.

### Audit

`check_composition` checks a whole composition against the craft table
(`src/shared/craft.ts`, shipped as the skill's `craft/rules.md`) and the
merged taste, from project data alone, and the host remembers the result per
composition for the opening (ADR 0128). `hard` must be fixed before handoff,
`warning` fixed or tacked with the reason, `review` is a style departure to
confirm. Only rules with a right answer: `undeclared-role`, `text-offscreen`
(hard); `title-hold`, `lower-third-hold`, `text-pops`, `title-safe`,
`motif-off-frame`, `captions-covered`, `caption-line-length`, `caption-lines`,
`caption-cue-min`, `caption-cue-max`, `short-clip`, `font-unavailable`,
`role-inconsistency`, `adjustment-empty` (warning: an Adjustment layer with no
enabled effect); `token-drift` (review); `lut-unavailable`
(hard) is an enabled `lut` effect whose LUT item is gone, not a LUT, or (with
the host's file check) missing on disk, one finding per LUT listing its layers;
`filter-invalid` (hard) is an enabled `custom.<filter_id>` effect whose filter
the project no longer holds or (the host compiles every filter before the
audit) whose source does not compile, one finding per filter listing its
layers; a filter's new source makes the audit stale. `font-unavailable` is
one finding per family chain that no source draws — not core, a project font, the
library, a CSS generic family (`sans-serif`) or (once this machine is scanned) installed — listing every layer
naming it; importing a project font makes the audit stale. `motif-off-frame` is a Motif canvas
reaching past the frame edge at its start or a transform key (a full-frame
canvas is exempt). `captions-covered` is an opaque layer — footage, a colour,
a plate Motif, a drawn scene (a frame-sized illustration Motif with no picture
prop, not on `ground: none`), or a Group holding one — on a track above a
caption track while cues are up. Group contents are checked through the
Group's transform and timing. Text extents are estimated (0.55 em advance,
1.25 em line). `revision` hashes the composition and taste revision; an audit
is fresh while both are unchanged. `start_export` and `end_agent_session`
audit the root when it is not fresh and report `audit` beside their result;
neither blocks the user or an export.

### Render and export

Export jobs are application-session jobs shared with the UI (ADR 0111).

- Presets (app-scoped, the export dialog's library): `list_export_presets`,
  `create_export_preset`, `update_export_preset`, `delete_export_preset`.
  `update_export_preset` takes any of `name`, `settings` and `default: true`
  and writes them together (one `update` change plus the default in one
  settings write). Built-ins (`builtin:match`, `builtin:hd`, `builtin:fullhd`,
  `builtin:uhd`) are read-only apart from `default: true` and adapt to the
  project; names are unique, ≤ 40 chars; presets store no engines, paths,
  ranges or caption outputs. The settings schema is in the tools' input schemas, not in results.
- Jobs: `get_export_options`, `start_export`, `get_export_status`,
  `retry_export` (an `awaiting_retry` finalization), `cancel_export`. With
  `preset_id`, its values then per-job `settings`; otherwise saved project
  settings over the default preset. Neither writes the project or a preset.
  `range` is `{ t_start_us, t_end_us }`, timeline µs, half-open.
  Reuse a `request_id` only when unsure a request arrived; different arguments
  under one id fail. Conflict policy `rename` (default) or `fail`; MCP never
  overwrites. Settings, `output_path` (absolute, in an existing folder or the
  project's own `output/`, created on demand; the extension
  `get_export_options` reports) and an `on_conflict: fail` collision
  are checked before a job exists and refused as `invalid_params`
  (`PathExists`, `PathNotFound`, `InvalidArgument`). `get_export_status`
  answers `{ job }`: the job named, else the active one, else the most recent;
  `null` only before any job ran. `wait_s` (≤ 60) blocks until that job's
  `state` changes (progress does not wake it) and answers at once when it is
  terminal; there are no progress notifications. A failed job's `error`
  carries its family's variant and data (`ResourceBusy` with `holders`).
  Only a completed status certifies `output_path`. `settings.captions_file`
  (`srt`/`vtt`) also writes the captions that play beside the video, named
  after it; the job then carries `captions_path`, or `captions_error` when it
  was not written (the video is unaffected; an agent's job never overwrites
  one). `render_frames` always draws captions. `settings.burn_captions: false` leaves captions out of the picture
  ([export.md § Captions](export.md#captions)). Export locks
  editing and project switching until terminal; closing MCP does not affect
  the job; jobs do not survive an app restart.
- `render_frames` — read-only JPEGs of the root through the export pipeline
  (same decode, Motif frames and compositor), at timeline `t_us` (1–24) or sampled
  over `layer_ids` (settled, middle, exit, after each cut and shot change;
  ≤ 24); a labelled contact sheet by default. `compare: { layer_id, without:
  "effects" | [effect ids] }` draws each time twice, "before" with that
  layer's enabled effects (or the listed ids, which must be its own) switched
  off for the call only, then "after" as the project stands; the sheet lays
  each pair side by side (two columns), frames carry `variant`, the answer
  echoes `compare { layer_id, effect_ids }`, at most 12 times, and without
  times it samples that layer (a root layer; one inside a Group needs `t_us`).
  `compare` and `without` do not combine; `rect` and `compare` refuse keys
  they do not name. The "before" and "after" of one call draw the same edit.
  `rect` (as `analyze_look`'s) crops every frame to the region, rendered wide
  enough (≤ 1920 px) for detail, and scales the crop so its longer side is
  `width`: a sliver region stays a sliver, never a canvas taller than
  `width`. Refused while an export runs or
  before the editor has announced the project. The preview yields its decoders
  for the call, as it does for an export, and says who holds them in place of
  its picture ("An agent is viewing" / "Exporting"); playback pauses and
  resumes after.
- Renderer capability (`renderer/render/rendererCapability.ts`, one query for
  preview, stills and export). Without WebGPU and WebGL2 Pixi falls back to its
  canvas renderer, which draws no clip effects, crops or transitions. A
  `render_frames` call whose frames hold any of them is refused before drawing:
  `invalid_request`, `RendererCannotDraw { renderer, missing, layer_ids, t_us,
  needs }`; frames without them render as usual. When effects are all it
  lacks, the refusal's `options` offer `without: ["effects"]`: the call then
  draws with effects skipped (the preview's effects-off mode, on any host, no
  project edit) and answers `omitted: ["effects"]`, or `omitted: []` when no
  frame held one, each skipped frame labelled "effects off" on the sheet; crops
  and transitions still refuse. An export whose range holds them fails before
  encoding with the same variant on the job's `error`; export takes no `without`.
  Another tool that draws frames (`analyze_look`, `preview_filter`,
  `match_look`) answers
  the refusal in its own name; the `without` way out stays only where the
  tool takes `without` (`analyze_look`).
  `encoder_engine` / `decode_engine: auto` pick what the host runs: no WebGL
  means WebCodecs encode (8-bit H.264/HEVC/AV1 at a bitrate) and no native
  decode; anything else fails as `EncoderUnavailable` naming `encoder_engine`.
- `project://compiled` shows the audio composition before rendering.

### Prompts

User-invoked workflows (slash menu / command palette), `native/src/mcp/prompts.rs`.
A person invoking one has no ids, so no prompt asks for one: a `clip` (or
`track`) argument names it in words, or is left out, and the body's first step
has the agent find it in `project://tracks` and ask when none or several fit.
A prompt body carries steps and tool names only; each tool's contract stays
in its description (convention 5).

- `/cut-pauses { clip?, threshold_db?, min_pause_us?, pad_us? }` — one
  `remove_pauses` call, or review first: `detect_pauses` → one `create_tacks`
  batch of region tacks → `remove_pauses { pauses }` with the ranges the user
  kept.
- `/auto-caption { clip?, language? }` — `transcribe_clip` →
  `apply_transcripts` with its `transcripts` as they came; never an uploading
  `backend` without the user's consent.
- `/voiceover { script, voice, speed?, track? }` — `synthesize_speech`,
  splitting a long script at paragraphs.

## Agent panel and lifecycle

- The shell mode is the user's (ADR 0169): switching it starts, ends and locks
  nothing, and no agent call switches it. The main-owned `AgentActivityService`
  (`main/agent/activity.ts`) holds one work session per project opening, keyed
  by the initiating MCP connection.
- A session ends by `end_agent_session`, a local end, a takeover or a definite
  transport close, releasing its undo lock; the user has a separate Unlock.
  There is no idle timeout. Running calls keep their attribution
  (`AsyncLocalStorage` carries call identity) and outcome.
- Activity is a structured stream separate from diagnostic logs: history ids,
  localized labels and object names, outcome, duration; bounded, redacted
  arguments. History keeps runtime provenance on snapshots, so restore,
  undo/redo and branch replacement mark effects applied or reverted; ids past
  the 4000-op provenance horizon read as unknown, never as reverted.
- Retention: the latest 1000 completed activities plus all running ones; not
  persisted; a project replacement starts a fresh stream and late results from
  the old opening are dropped. Deltas are versioned by opening id and revision;
  the renderer repairs gaps with a snapshot.
- The panel lives in Screening's Activity tab (ADR 0169). Pressing the header's agent pill opens Screening on Activity.
  Quick successful reads fold; slow calls, writes and failures stay
  individual (`readOnlyHint` decides a read). Checkpoint restore is gated by
  availability, lock and pending restore. Screening can jump the player to a
  review item's time without selecting, entering compositions or starting
  playback; there is no object navigation into Editing yet.
- The connection header shows the listening service, registered clients
  (name/version, last request) and running calls. Registration is not a
  heartbeat.

## Review

After agent work the user reviews what differs from the state they last
accepted (ADR 0115). The diff is pure: entities compared by identity, each its
own added/removed/modified change, facts from the entity's own values, no
inferred cause or carried moves (ADR 0116). A change is unreviewed when an
Agent-sourced commit touched the entity since the baseline. The list is settled
as a whole — *Approve all* (moves the baseline, records nothing) or *Revert
all* (a recorded restore to the baseline, under the history lock) — and both
refuse when the view has moved on. The latest brief alone can also be
reverted through history (ADR 0166 § Three ways, path 2): a recorded restore
to the entry before its first one since the baseline, one undo step, refused
with the reason (`BriefNotLatest`, `HistoryNotAtTip`, `BriefBeforeBaseline`,
`BriefHistoryGone`, `HistoryLocked`, `ViewMoved`). It is a UI path only, with
no MCP verb, so a lock-holding agent cannot reach it; an agent puts a brief
back by editing (`project://briefs/{id}/changes`). Removed entities are drawn at their
baseline place, labelled as such. Tacks paint in their own Review lane under
the marker lane while the Review overlay is on and the opening has had a
session or a tack; overlapping chips collapse into a group chip. Screening's
lane strip shows the same changes in its Changes row and open `question`
tacks in its Briefs row, where the user answers them with a brief
(`reply_to`).

## Tool description quality

Every client reads the whole catalog into context every session, so each
sentence is a standing cost.

- **A description carries**: what the tool does and when to pick it over a
  sibling; non-obvious argument semantics and defaults; the return shape; the
  refusals an agent must plan around, by name. An unrecorded write ends with
  "Unrecorded."
- **The schema carries**: a one-line meaning with unit for every property;
  enums for closed vocabularies; `param_key` as the animatable enum plus the
  effects pattern; `update_layer_params.patch` as one `oneOf` per kind,
  generated from the parser's key table. A `null` arm only where null means
  something omission does not. A variant is a self-contained `oneOf` arm that
  repeats every sibling field, and no tool schema branches at its root:
  Codex renders only the arms of an object that has both, so fields beside
  constraint-only arms vanish. A cross-field rule ("exactly one of") is the
  description's and the parser's.
- **Neither carries**: types in prose, mechanics, rationale, history (this
  doc), or the moment-of-failure explanation (the error message).
- **Gates**: `mcp.description-budget.test.ts` caps descriptions at 700 chars
  (≤ 17 allowlisted complex tools at 1100), nested property descriptions at
  260, and the compact tools array at 158,000 UTF-8 bytes; it also refuses
  `$schema`, `title`, `format` and `default: null` in schemas.
  `mcp.schema-semantics` pins enums and variants to the parsers and refuses
  a root-level branch or an arm that drops a sibling field.
  `npm run mcp:catalog:check` regenerates the Rust snapshot from the built
  addon and fails on drift (CI, `build`, `build:e2e`).
  `mcp.docs-coverage.test.ts` requires every advertised tool, resource and
  prompt to be named in this doc.

## Error model

A refusal is the tool's **answer**, not a protocol fault: every failure inside
a tool returns `isError: true` with text that names the cause and the options
— the one part every client shows the model. `structuredContent` mirrors it:
`code` (`invalid_params` when the caller can fix it, `invalid_request` when no
argument can, `internal` otherwise; `cancelled` for a cancelled compute job),
`message`, `error` (the variant, always present), ids and `options[]`. Nothing
lives only in `structuredContent`.

```json
{
  "isError": true,
  "content": [{ "type": "text", "text": "layer overlap on track 7f3a…: [5000000, 10000000) µs collides with layer 9c1d… at [4200000, 8000000) µs. … Options: …" }],
  "structuredContent": {
    "code": "invalid_params", "message": "…", "error": "LayerOverlap",
    "blocking_layer": "9c1d…", "options": [{ "action": "move_layers", "layer_id": "9c1d…" }]
  }
}
```

- Every `CommandError` has its own arm in `mapCommandError`
  (`main/state/mcp-commands.ts`), which takes the raising tool because a
  remedy can depend on it (only `delete_layers` and `move_layers` are told
  "add it to `layer_ids`"). `LayerOverlap` options are validated against the geometry.
  `mcp.error-vocabulary.test.ts` keeps any variant from falling through to its
  bare name.
- Host-raised families (not `CommandError`): `NoProjectOpen`
  (`invalid_request`, `NO_PROJECT_OPEN_MESSAGE` in `main/mcp/toolResult.ts`);
  the workspace errors of `open_project` / `create_project` — wrong path or
  name (`invalid_params`), or a folder that cannot be opened here
  (`ProjectSchemaTooNew`, `ProjectInvalid`, …; `invalid_request`, so a client
  that retries on `invalid_params` does not loop); the tack store's
  `TackLimit` / `NoCurrentCall` (`invalid_request`) and `TackNotFound` plus
  argument errors (`invalid_params`); `resolve_pointer`'s `PointerMalformed`,
  `PointerProjectMismatch`, `PointerTargetGone` and `PointerOutOfRange`
  (`invalid_request`).
- One mapper at the boundary: every refusal, from any route (TS, Rust,
  export, render, Motif, file IO), leaves through `toolErrorResult`
  (`main/mcp/toolResult.ts`). It rewrites foreign text (`main/mcp/faultText.ts`):
  Electron's `Error invoking remote method '…'` wrapper is dropped, errno text
  becomes a sentence with its own variant (`PathNotFound`, `PathExists`,
  `PermissionDenied`, `DiskFull`, …), and a resource-admission refusal becomes
  `ResourceBusy` (the MiB it needed and found, the `holders`, `retry_after_s`)
  or, for a claim no wait admits, `ResourceBudget` naming Settings ›
  Performance › Memory target and the target that would admit it. A route that names no
  variant gets the code's (`InvalidArgument`, `InvalidRequest`, `Internal`).
  Export refusals map the job service's codes onto variants
  (`exportRefusal`, `main/mcp/exportTools.ts`); an unknown argument names the
  key and the export tool that takes it. A failed job's `error.message` in an
  export record is said in the same words.
- `mcp.error-vocabulary` sweeps every catalog tool (TS, Motif, export and the
  Rust snapshot) and fails on a refusal outside this shape, and on
  `Error invoking remote method`, an errno prefix or `media:job_complete` in
  any result text.
- JSON-RPC errors are reserved for faults of the request: an unknown tool name
  (`-32602`), a failing `resources/read` or `prompts/get` (no `isError`
  slot; a gated resource read is `InvalidRequest` with the no-project message;
  a URI that names nothing is MCP's resource-not-found, `-32002`).
- Arguments are checked before dispatch on every route: TS parsers, or the
  advertised schema for motif and Rust-parsed tools, so all missing fields are
  named at once in the tool's own vocabulary.

## Speech (optional, user-supplied)

Speech-to-text runs over pluggable backends — OpenAI Whisper (cloud),
whisper.cpp and FunASR sidecars (local), and `byo_endpoint`, any
OpenAI-compatible transcription server (ADR 0036). Keys live in `safeStorage`;
main injects the selected model's config into every call that resolves an
engine, so the Rust resolver is stateless. Transcription uses the model
selected in Settings → Transcription (a picker that activates a model only
after its downloads install and a minimal inference succeeds); nothing is
substituted (ADR 0064). When it cannot run and the call names no `backend`,
the refusal says it is the model selected in Settings, names what is missing,
and lists the options: repair or reselect it, a ready local engine to pass as
`backend`, or an engine that uploads (`openai`, `byo_endpoint`) — only with the
user's consent. An OpenAI key also enables
`synthesize_speech`; TTS picks by preference, then a default order.
Unconfigured speech tools stay listed and refuse naming the Settings panel.

- `transcribe_clip { layer_ids }` — one timeline-absolute envelope per layer,
  in order: `{ source { layer_id, signature }, backend, segments (with
  words), language, word_timing }`, ready for `apply_transcripts`; a
  layer that refuses goes to `failed` with its message. A VideoClip is read
  through its linked Audio member, the audio that plays (the rule
  `detect_pauses`, `remove_pauses` and `extract_clip_audio` share).
  `word_timing` is `exact` (engine token offsets) or `interpolated_from_cue`.
  Retimed times are projected by the playback rate. `language` is BCP-47 (the
  engine gets its primary subtag); a model whose catalog entry lists its
  languages (`paraformer-zh`: `zh`) refuses a requested or detected language
  outside them, `LanguageNotCovered`, with the ready engines that cover it.
  Network engines get audio over 10 min in pieces cut at the quietest 200 ms
  near each mark. `backend` is a **strict** override (that engine or an error
  naming the missing piece). `word_timestamps` defaults to true;
  `normalize_audio` (default false) applies constant gain toward −3 dBFS
  (≤ +24 dB) to a private copy and reports it. A retry after a client timeout
  joins the running job.
- `extract_clip_audio` — for an agent with its own speech model: a JSON block
  plus a base64 mono 16 kHz 16-bit WAV of the **original source audio** (before
  gain, effects, mix), ≤ 60 s of source per call; the block's window is
  `t_start_us`/`t_end_us` and `src_in_us`/`src_out_us` with `rate {num, den}`,
  so offset `w` maps to `t_start_us + w / rate`. Resolves no backend, uploads nothing, needs
  nothing configured.
- `synthesize_speech` — OpenAI tts-1 to `Cache/voiceover/<hash>.mp3`,
  imported and placed as a voiceover Audio layer in `composition_id` (root by
  default; start: that composition's end; lane: `target_track_id`, else the
  topmost unlocked track whose audio lane is free across the clip, else a new
  "Voiceover" track). One placement or none: a refused placement takes the
  new pool row back out. `cached` means no API call was billed.
- `byo_endpoint` posts multipart WAV to the user's full URL, asks for
  `verbose_json` with word and segment timestamps, retries once as `srt` on
  400/415/422 or a missing `segments` array, and remembers the working format
  per URL for the process. Per-model request timeout 10–3600 s, defaulting to
  the local sidecars' guard (60 s + 10 s per audio second).

Human entries use the same code: main serves `transcribe_clip`,
`detect_pauses` and `describe_clip` to the renderer through
`callClipComputeTool` (`main/mcp/server.ts`), and `apply_subtitles` /
`synthesize_speech` are hybrid channels shared with MCP. `drop_shot_markers`,
`apply_shot_cuts` and `mark_pauses` are renderer-only hybrids because agents
compose them from existing tools; `remove_pauses` has a tool because its
splits, deletes and gap closing must be one recorded edit.

## Video understanding (optional, user-supplied)

The twin of Speech for what is in a shot: a `SceneDescriber` trait with
Qwen3-VL and MiniCPM-V (`llama-mtmd-cli` sidecars) and an OpenAI-compatible
endpoint (a hosted VLM is the same describer with another URL). All get the
same sampled frames with `<t s>` markers.

- `describe_clip` — `{ backend, model, summary?, media_id, mapping?,
  segments: [{ src_start_us, src_end_us, text, tags }] }` for a source window
  (`src_start_us`/`src_end_us`, default the whole item, or the source the
  layer plays), sampled at `fps` everywhere in the window (never sparser
  for longer windows), described in chunks (16 frames locally; 1–64 and up to
  8 concurrent for an endpoint). Over 3600 frames is refused naming the longest
  window that fits. `fps`, `focus` and `language` default to the app's
  settings, injected by main into calls and into both description resources.
  The app's `purpose` `clip` (default) or `shot` keep separate caches (not an
  MCP argument): describing a clip does not mark its shots described, and
  legacy mixed-purpose entries are ignored. `byo_endpoint` uploads frames;
  the two local engines do not.
- Results are cached as runs of finished chunks, resumable after a cancel or
  failure; `refresh` redoes an exact window (ADR 0147). Runs read tidied, and a
  `clip` window longer than one request gets a `summary`
  ([notes](notes/descriptions-vlm-facts.md#long-clips-tidy-and-summary-2026-10-27)).
  The cache key includes backend, model, fps, focus, language and prompt
  version.
- The selected model serves the call; `backend` is a strict override. Neither
  ever substitutes another engine, so a local choice never uploads
  (ADR 0064). Endpoint requests retry 408/429/5xx
  (≤ 3 attempts in 45 s) and are bounded per chunk by the model's request
  timeout (default 300 s + 20 s per frame). Timeout, frames per request and
  concurrency are run tuning, outside the cache key.
- Settings → Video understanding has its own `vlm_endpoint` key; local
  engines are app-managed downloads (ADR 0039).

## Observability

MCP calls flow through the `LogBus` into the status-bar console
([status-log.md](status-log.md)): a `Started` + `Ok/Err` pair per call sharing
one `op_id`, truncated args/result/error in `details`, filterable by category
`Mcp` and source `Agent { client }`.
