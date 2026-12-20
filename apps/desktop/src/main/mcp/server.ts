import { EXPORT_TOOL_DEFS, EXPORT_TOOLS, EXPORT_PRESET_TOOLS, EXPORT_STATUS_MAX_WAIT_S, exportRefusal, cannotDrawAs, unknownExportArguments } from "./exportTools";
import { matchLook, MatchLookRefusal, type MatchLookArgs } from '../luts/matchLook'
import { jpegOrientation, orientRgba, stillDimensions } from './stillHeader'
import { analyzeLook, isNormRect, summarizeLooks, type LookStats, type NormRect, type RgbaImage } from '../../shared/look/analyze'
import { describeFault } from "./faultText";
import { beatSamples } from "./frameSamples";
import { runExportPresetTool } from './exportPresetTools';
import { ExportJobError } from "../exportJobs";
import { ExportValidationError } from "../../shared/exportValidation";
import { exportWire } from "../../shared/exportJob";
import { beginModelUse } from "../model-usage";
import { randomUUID } from 'node:crypto'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ReadResourceRequestSchema,
  SubscribeRequestSchema,
  UnsubscribeRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
  type CallToolRequest,
  type ReadResourceRequest,
  type SubscribeRequest,
  type UnsubscribeRequest,
  type GetPromptRequest,
  type ServerResult,
  ErrorCode,
  McpError,
} from '@modelcontextprotocol/sdk/types.js'
import type { CaptureArgs } from '../motif/captureQueue.js'
import { MotifError } from '../../shared/motifs/errors.js'
import type { MotifFramePriority } from '../../shared/motifs/frameTransport.js'
import { APP_SCOPE_RESOURCES, HYBRID_TOOLS, LIBRARY_TOOLS, routeMcpTool, servesWithoutProject } from './mutationTools.js'
import { lutFileStem } from '../luts/createLut.js'
import { canonicalizeProps, MotifPropError, type Manifest } from '../../shared/motifs/catalog.js'
import { mediaPropProblem } from '../../shared/motifs/mediaProp.js'
import { agentMotifRow, shapeMotifMcpResult } from './motifResult.js'
import { composeMotifSheet } from './motifSheet.js'
import { runHybrid } from '../state/hybrids.js'
import { captureImportSession } from '../state/mediaImport.js'
import { libraryListing, runLibraryTool, type LibraryToolHost } from './libraryTools.js'
import { readPooledLutText } from '../luts/lutFile.js'
import { CLIP_SLICE_TOOLS, HEARD_SLICE_TOOLS, resolveClipSliceArgs, resolveHeardSliceArgs, resolvePauseComputeArgs, TWO_SLICE_TOOLS, resolveTwoSliceArgs } from '../state/clip-slice-forward.js'
import { resolvePauseSubject } from '../state/pauseSubject.js'
import { sourceSignature } from '../state/mutations/textCorrection.js'
import { serveProjectResource, buildResourceInjection, RESOURCE_NOT_FOUND } from '../state/resource-views.js'
import { withDerivativeState } from '../state/derivative-jobs.js'
import type { TsActorHost } from '../state/ts-actor-host.js'
import type { MediaItem } from '../state/model.js'
import type { ActorHandle, ChangeEvent } from '../state/actor.js'
import type { Actor } from '../state/history.js'
import { mergeMcpCatalog, mergeMcpResources } from './mcpCatalog.js'
import { MCP_TOOL_DEFS, MCP_TOOLS, McpArgError, mcpDef, type McpErrorCode, type McpToolErrorJson, type ToolAnnotations } from '../state/mcp-commands.js'
import { NO_PROJECT_OPEN_MESSAGE, noProjectOpenResult, toolErrorResult, thrownToToolError, UnknownToolError } from './toolResult.js'
import { sharedFilterCompiler, type FilterCompileResult } from '../filters/compileFilter.js'
import { FILTERS_MAX } from '../state/schema6Shapes.js'
import { parseFilterParams, parseFilterSource } from '../filters/filterDefinition.js'
import { filterParamDecls, filterStoredSpecs, filterVersionKey, type FilterParamDecl } from '../../shared/filters/contract.js'
import type { FilterParamDef } from '../state/model.js'
import { locateLayer } from '../state/mutations/helpers.js'
import { toolRecord } from '../state/mcp-results.js'
import { mcpActor } from '../state/mcp-actor.js'
import { argProblemMessage } from './argCheck.js'
import { importRecord, shapeHybridResult } from './hybridResult.js'
import { PROJECT_TOOLS, runProjectTool } from './projectTools.js'
import { MOTIF_TOOL_DEFS, MOTIF_RESOURCE_DEFS } from './motifToolDefs.js'
import { HOST_RESOURCE_DEFS, HOST_RESOURCE_TEMPLATES, mediaResourceDefs } from './hostResources.js'
import { isSkillUri, readSkillResource, readSkillView, skillResourceDefs } from './skillResources.js'
import { mcpInstructions } from './instructions.js'
import { AgentServiceError } from '../agent/activity.js'
import { effectsCatalogView } from '../../shared/effects/catalogView.js'
import { withLog, NO_MCP_LOG, type McpCommitWindow, type McpLogDeps, type McpRowSummary } from './withLog.js'
import { TACK_TOOLS, isTacksUri, readTacksResource, readTacksView, runTackTool } from './tackTools.js'
import { briefChangesId, isBriefsUri, parseBriefsQuery, readBriefChangesResource, readBriefsResource, readBriefsView, runUpdateBrief } from './briefTools.js'
import { runResolvePointer } from './pointerTools.js'
import { runSearchMoments } from './momentTools.js'
import { heldForAudit } from '../lint/audits.js'
import { ComputeCancelledError, type ComputeCaller } from '../compute/jobs.js'
import { clipJobSpec } from '../compute/clipJob.js'
import { mcpComputeCaller } from './computeCaller.js'
import { COMPUTE_TOOLS, type ComputeTool } from '../../shared/compute-jobs.js'

type Backend = import('@lmcut/core').Backend

interface Envelope {
  ok: boolean
  result?: unknown
  error?: { code: McpErrorCode; message: string; data?: unknown }
}
/** Envelope code → JSON-RPC code. `not_found` is Rust's resource-not-found,
 *  which MCP spells `-32002`; for a TOOL it means an unknown name, and
 *  `unwrapToolEnvelope` turns that into `UnknownToolError` before this map. */
const CODE_MAP: Record<string, number> = {
  invalid_params: -32602, invalid_request: -32600, not_found: RESOURCE_NOT_FOUND, internal: -32603,
}

/** Map a parsed {ok,result|error} envelope to the SDK result, or THROW the
 *  SDK-shaped error. The throwing form is right for `resources/read` and
 *  `prompts/get`, whose results have no `isError` slot, and for the renderer's
 *  own clip-compute path (`callClipComputeTool`), where a throw is what the IPC
 *  bridge turns into a rejected promise. A TOOL call never surfaces one of these
 *  to an agent: `handleCallTool` catches it and answers with an `isError`
 *  result (`toolResult.ts`). The TS actor.mcpCall returns this same envelope
 *  shape as Rust's reply(). */
function unwrapEnvelope(env: Envelope): unknown {
  if (env.ok) return env.result
  const err = env.error!
  const { message, data } = withDerivativeState(err)
  const e = new Error(message) as Error & { code?: number; data?: unknown }
  e.code = CODE_MAP[err.code] ?? -32603
  e.data = data
  throw e
}
function unwrap(json: string): unknown { return unwrapEnvelope(JSON.parse(json) as Envelope) }

/** Per-call speech config provider (transcribe_clip): the merged backend-config
 *  snapshot the stateless resolver reads (ADR 0036) keyed by backend tag, plus
 *  the selected engine, injected as a SOFT preference. Built at call time, so a
 *  key saved or a model switched a moment ago is what the next call runs on.
 *  `synthesize_speech` gets the same `config` at the host's compute facade. */
export type SpeechProvider = () => {
  config: Record<string, unknown>
  preferred: string | null
  /** The languages the selected model covers, by backend tag (its catalog
   *  entry's); absent → the engine is taken to cover any. */
  languages?: Record<string, readonly string[]>
}
const NO_SPEECH: SpeechProvider = () => ({ config: {}, preferred: null })

/** Per-call VLM config provider (describe_clip + media://{id}/description): the
 *  merged backend-config snapshot the stateless resolver reads (ADR 0024) keyed
 *  by backend tag, plus the user's SOFT preferred engine. Like speech's, it is
 *  not held on the napi `Backend` — it rides in with each call.
 *
 *  `preferred`, `language`, `fps` and `focus` ride along because the description
 *  cache is keyed by all four — `preferred` through the backend it resolves and
 *  that backend's model label: the tool that WRITES a cache entry and the
 *  resource that READS one have to name the same view or every source reads as
 *  undescribed. One provider, so they cannot disagree — and it is the app's
 *  Video-understanding settings, not this layer's guess.
 *  `null` = the caller has no UI to speak for (a bare-core read), which Rust
 *  resolves to no preference / `Language::DEFAULT_TAG` / `DEFAULT_FPS` /
 *  `Focus::General`. */
export type VlmProvider = () => {
  config: Record<string, unknown>
  preferred: string | null
  language: string | null
  fps: number | null
  focus: string | null
}
const NO_VLM: VlmProvider = () => ({
  config: {},
  preferred: null,
  language: null,
  fps: null,
  focus: null,
})

/** The baked peaks file `detect_pauses` must read for one SUBJECT Audio layer,
 *  or `null` for "the media's own" (spec Decision 11). Supplied by the host,
 *  because the bake state lives in main's audio-fx baker and nowhere else — it
 *  is a derivation, never project state (ADR 0063).
 *
 *  A build with no baker (every test harness, a bare-core call) answers `null`
 *  and reads the raw peaks, which is the same fallback a not-yet-baked layer
 *  takes. */
export type PeaksPathProvider = (subjectLayerId: string) => string | null
const NO_PEAKS_PATH: PeaksPathProvider = () => null

/** One Motif frame as a base64 PNG (`MotifCapturer.capturePng`). The host
 *  supplies it once the capturer exists; until then, and in a build without
 *  one, a preview is refused as `closed`. */
export type MotifPngCapture = (args: CaptureArgs, options: { priority: MotifFramePriority }) => Promise<string>
const NO_MOTIF_CAPTURE: MotifPngCapture = () => Promise.reject(new MotifError('closed', 'Motif capture is not available yet'))

/** The arguments `preview_motif` takes: its advertised schema's, no alias. */
const PREVIEW_MOTIF_ARGS: ReadonlySet<string> = new Set(Object.keys((MOTIF_TOOL_DEFS.find((d) => d.name === 'preview_motif')!.inputSchema as { properties: Record<string, unknown> }).properties))
/** A `preview_motif` frame's width when no bound is given, and the most
 *  frames one sheet holds: `render_frames`' own. */
const PREVIEW_FRAME_WIDTH = 640
const PREVIEW_MAX_FRAMES = 24

/** One clip-compute tool call: resolve the `{ layer, media }` slice from the
 *  actor (the sole state owner), inject the engine-selection hints the stateless
 *  Rust resolvers read, dispatch, and unwrap the envelope.
 *
 *  Exported because the renderer reaches the same tools through
 *  `backend:invoke`'s `clipCompute` route (`state/router.ts`), and both surfaces
 *  must be ONE code path: a human and an agent asking the same clip the same
 *  question have to get the same engine and the same slice, and two copies of
 *  this injection would be exactly how that stops being true.
 *
 *  Read/compute only — no arm here writes. The write half of a recipe (the SRT
 *  a transcript becomes, the layer a synthesis lands as) is a hybrid channel.
 *
 *  `transcribe_clip` / `describe_clip` run as JOBS when the host has the
 *  registry (`tsHost.computeJobs`, ADR 0121): the same question about the same
 *  source span joins the job already running, whoever asked, and `caller` says
 *  how this one may cancel, leave, and hear the phases. A cancelled job throws
 *  `ComputeCancelledError`. A host without the registry (a test stub, a bare
 *  harness) calls the backend directly, as before. */
export async function callClipComputeTool(
  backend: Backend,
  tsHost: TsActorHost,
  name: string,
  args: Record<string, unknown>,
  getSpeech: SpeechProvider = NO_SPEECH,
  getVlm: VlmProvider = NO_VLM,
  peaksPathFor: PeaksPathProvider = NO_PEAKS_PATH,
  caller?: ComputeCaller,
): Promise<ServerResult> {
  // `detect_pauses` takes its own resolver: the slice is the SUBJECT Audio
  // layer, not the layer the caller named, and the peaks file rides with it
  // (spec Decisions 1 and 11).
  const merged = name === 'detect_pauses'
    ? resolvePauseComputeArgs(args, tsHost.actor.snapshot(), peaksPathFor)
    : HEARD_SLICE_TOOLS.has(name) ? resolveHeardSliceArgs(name, args, tsHost.actor.snapshot())
    : resolveClipSliceArgs(args, tsHost.actor.snapshot())
  // ADR 0064: inject the explicitly selected model backend. None stays unset;
  // native resolution does not choose another configured model implicitly.
  // An agent's explicit backend override remains authoritative.
  // Speech, like vision below, resolves against the per-call configuration
  // (ADR 0036): nothing is held natively, so this injection is the whole config.
  if (name === 'transcribe_clip') {
    const speech = getSpeech()
    merged.speech_config = speech.config
    if (speech.languages) merged.model_languages = speech.languages
    if (merged.backend == null && speech.preferred && speech.preferred !== 'auto') {
      merged.preferred_backend = speech.preferred
    }
  }
  // Vision resolves against the selected profile's per-call configuration.
  if (name === 'describe_clip') {
    const vlm = getVlm()
    merged.vlm_config = vlm.config
    if (merged.backend == null && vlm.preferred && vlm.preferred !== 'auto') {
      merged.preferred_backend = vlm.preferred
    }
    // The UI language as the DEFAULT and not an override: `language` is an
    // advertised arg, so an agent asking for Japanese prose about a clip must
    // get it whatever the app's chrome is set to. Only an unset one is filled —
    // and filling it here rather than leaving it to Rust's own default is what
    // makes the renderer's runs land in the view the shot rows read back.
    if (merged.language == null && vlm.language) merged.language = vlm.language
    // The other two view axes take the same default-not-override rule, for the
    // same reason: an agent that asked for a specific sampling or focus keeps
    // it, and an omitted one is filled from the app's setting — which is what
    // makes a renderer run land in the view the shot rows read back.
    if (merged.fps == null && vlm.fps != null) merged.fps = vlm.fps
    if (merged.focus == null && vlm.focus) merged.focus = vlm.focus
  }
  if (merged.media) {
    const unheld = await refuseUnheldSources(tsHost, name, [merged.media])
    if (unheld) return unheld
  }
  // The registry holds the model lease for the job's whole native life, not
  // per caller; an unresolved slice runs plain — Rust refuses it at once.
  const spec = COMPUTE_TOOLS.has(name) && tsHost.computeJobs ? clipJobSpec(name as ComputeTool, merged) : null
  if (spec) return unwrap(await tsHost.computeJobs!.run(spec, caller)) as ServerResult
  const release = COMPUTE_TOOLS.has(name) ? beginModelUse() : () => {}
  try { return unwrap(await backend.mcpCallTool(name, JSON.stringify(merged))) as ServerResult }
  finally { release() }
}

/** `transcribe_clip { layer_ids }`: one clip-compute run per layer, in order,
 *  each answered with the `source` `apply_transcripts` checks — the layer that
 *  was read (a VideoClip's linked Audio member) and its signature at the start
 *  of the run. A layer that refuses goes to `failed` with its message, so one
 *  bad id does not throw away the runs before it; the call is an error only
 *  when every layer refused. */
async function transcribeLayers(
  backend: Backend, tsHost: TsActorHost, args: Record<string, unknown>,
  getSpeech: SpeechProvider, getVlm: VlmProvider, peaksPathFor: PeaksPathProvider, compute?: ComputeCaller,
): Promise<ServerResult> {
  const { layer_ids: ids, ...rest } = args as { layer_ids: string[] } & Record<string, unknown>
  if (!Array.isArray(ids) || ids.length === 0) return toolErrorResult({ code: 'invalid_params', message: 'transcribe_clip: layer_ids names no layer', data: { field: 'layer_ids' } })
  if (new Set(ids).size !== ids.length) return toolErrorResult({ code: 'invalid_params', message: 'transcribe_clip: layer_ids names a layer twice', data: { field: 'layer_ids' } })
  if (ids.length > 1 && (rest.t_start_us != null || rest.t_end_us != null))
    return toolErrorResult({ code: 'invalid_params', message: 'transcribe_clip: t_start_us / t_end_us narrow one layer\'s window — send them with a single layer id', data: { field: 't_start_us' } })
  const transcripts: Array<Record<string, unknown>> = []
  const failed: Array<{ layer_id: string; message: string }> = []
  let firstFailure: ServerResult | null = null
  for (const id of ids) {
    const snapshot = tsHost.actor.snapshot()
    const subject = resolvePauseSubject(id, snapshot)
    const source = subject.ok ? { layer_id: subject.subject.id, signature: sourceSignature(subject.subject) } : null
    let result: ServerResult
    try { result = await callClipComputeTool(backend, tsHost, 'transcribe_clip', { ...rest, layer_id: id }, getSpeech, getVlm, peaksPathFor, compute) }
    catch (e) {
      if (!(e instanceof McpArgError)) throw e
      result = toolErrorResult(e.toJson())
    }
    const r = result as { isError?: boolean; content?: Array<{ text?: string }> }
    const text = r.content?.[0]?.text ?? ''
    if (r.isError || !source) {
      failed.push({ layer_id: id, message: text || 'the layer plays no sound' })
      firstFailure ??= result
      continue
    }
    transcripts.push({ source, ...(JSON.parse(text) as Record<string, unknown>) })
  }
  if (transcripts.length === 0 && ids.length === 1 && firstFailure) return firstFailure
  if (transcripts.length === 0) return toolErrorResult({ code: 'invalid_request', message: `transcribe_clip: every layer refused — ${failed.map((f) => `${f.layer_id}: ${f.message}`).join('; ')}`, data: { failed } })
  return toolRecord({ transcripts, ...(failed.length ? { failed } : {}) }) as unknown as ServerResult
}

/** What an agent reads for a cancelled job. Only a job someone ELSE cancelled
 *  ever reaches a client — one that cancelled its own call gets no response at
 *  all, by the protocol — so the text names who did it when it was the user. */
function cancelledToolResult(e: ComputeCancelledError): ServerResult {
  return toolErrorResult({ code: 'cancelled', message: e.message, data: { job_id: e.jobId, cancelled_by: e.reason } })
}

/** The Rust catalog is static for the life of the process — `tool_table!` is a
 *  compile-time table — so it is parsed once per backend and shared by
 *  `tools/list`, `resources/list` and the argument gate below. Keyed weakly on
 *  the backend object so a test's fake backend is its own catalog. */
interface RustCatalog {
  tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown>; input_schema?: Record<string, unknown>; annotations?: ToolAnnotations }>
  resources: Array<{ uri: string; name?: string; description?: string; mimeType?: string }>
}
const rustCatalogs = new WeakMap<object, Promise<RustCatalog>>()
export function rustCatalog(backend: Backend): Promise<RustCatalog> {
  let p = rustCatalogs.get(backend)
  if (!p) {
    p = backend.mcpCatalog().then((json) => {
      const c = JSON.parse(json) as Partial<RustCatalog>
      return { tools: c.tools ?? [], resources: c.resources ?? [] }
    })
    // A failed read must not poison every later call with the same rejection.
    p.catch(() => { rustCatalogs.delete(backend) })
    rustCatalogs.set(backend, p)
  }
  return p
}

/** A tool's parsed envelope → the SDK result. A refusal becomes an `isError`
 *  result (`toolResult.ts`); only an unknown tool name still throws, because
 *  that is a malformed request and not a tool's answer. */
function unwrapToolEnvelope(json: string, name: string): ServerResult {
  const env = JSON.parse(json) as Envelope
  if (env.ok) return env.result as ServerResult
  const err = env.error!
  if (err.code === 'not_found') throw new UnknownToolError(name)
  return toolErrorResult({ ...err, ...withDerivativeState(err) })
}

/** The argument gate for the routes that have no TS parser of their own.
 *
 *  A TS-owned hybrid def (`auto_split_by_shot`, `remove_pauses`) carries a
 *  `parseDedicated`; running it here refuses a malformed id in the same words
 *  every table tool uses (the bijection gate runs it too, but on fixtures). A
 *  motif tool and a Rust-sourced tool are checked against their advertised
 *  schema (`argCheck.ts`), so a missing `draft_id` or a `mode` outside its enum
 *  is named here rather than surfacing as a store lookup for `undefined`, and
 *  a Rust tool missing two fields is refused once in its own vocabulary instead
 *  of serde's one-field-at-a-time text. Returns the refusal, or null when the
 *  args pass. */
async function refuseBadArgs(backend: Backend, name: string, args: Record<string, unknown>): Promise<ServerResult | null> {
  if (HYBRID_TOOLS.has(name) && MCP_TOOLS.has(name)) {
    try { mcpDef(name).parseDedicated?.(args) }
    catch (e) { if (e instanceof McpArgError) return toolErrorResult(e.toJson()); throw e }
    return null
  }
  const motif = MOTIF_TOOL_DEFS.find((d) => d.name === name)
  const tool = motif ? undefined : (await rustCatalog(backend)).tools.find((t) => t.name === name)
  const schema = motif?.inputSchema ?? tool?.inputSchema ?? tool?.input_schema
  const message = schema ? argProblemMessage(name, schema, args) : null
  return message === null ? null : toolErrorResult({ code: 'invalid_params', message })
}

/** The names whose advertised `annotations.readOnlyHint` is true, from the
 *  same merged catalog `tools/list` serves, once per backend. A Rust catalog
 *  that cannot be read leaves the TS-owned reads, so the split degrades to
 *  "Rust tools are operations" rather than to a throw on every call. */
const readOnlySets = new WeakMap<Backend, Promise<Set<string>>>()
function readOnlyTools(backend: Backend): Promise<Set<string>> {
  let p = readOnlySets.get(backend)
  if (!p) {
    const names = (rust: ReadonlyArray<{ name: string; annotations?: ToolAnnotations }>): Set<string> =>
      new Set(mergeMcpCatalog(rust, [...MCP_TOOL_DEFS, ...MOTIF_TOOL_DEFS, ...EXPORT_TOOL_DEFS]).filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name))
    // A backend that throws synchronously (no catalog method at all, as some
    // test doubles have) is the same case as one whose catalog rejects.
    const attempt = Promise.resolve().then(() => rustCatalog(backend)).then((c) => names(c.tools))
    // Only a catalog that was read is remembered: a failed read answers the
    // TS-owned reads for this call and is retried on the next.
    attempt.catch(() => { if (readOnlySets.get(backend) === p) readOnlySets.delete(backend) })
    p = attempt.catch(() => names([]))
    readOnlySets.set(backend, p)
  }
  return p
}

/** A tool that reads a pool item's bytes is refused when its file no longer
 *  holds them: the answer would be cached under the bytes the item records
 *  (ADR 0153). Null when every source is there and holds them. An item still
 *  importing, or none at all, is left to the tool. */
export async function refuseUnheldSources(tsHost: Pick<TsActorHost, 'poolFiles'>, name: string, sources: unknown[]): Promise<ServerResult | null> {
  for (const media of sources as (MediaItem | null | undefined)[]) {
    if (!media) continue
    const state = await tsHost.poolFiles.settle(media)
    if (state === 'missing') return toolErrorResult({ code: 'invalid_request', message: `${name}: the source file ${media.path_abs} is missing — import the original file again to restore it`, data: { error: 'SourceMissing', media_id: media.id } })
    if (state === 'changed') return toolErrorResult({ code: 'invalid_request', message: `${name}: ${media.path_abs} was changed outside LMCut and no longer holds this media — import the original file again to restore it, or import the new file as new media`, data: { error: 'SourceChanged', media_id: media.id } })
  }
  return null
}

/** CallTool routing (tsHost present): mutations → TS actor.mcpCall, hybrid →
 *  runHybrid, rust → backend (native reads/compute that take an injected state slice).
 *
 *  Every failure inside a tool comes back as an `isError` RESULT, whatever route
 *  raised it and however it was raised — an envelope, a thrown `CommandError`
 *  JSON, serde text, an OS message. The one throw that escapes is an unknown
 *  tool name, which the SDK turns into the JSON-RPC error the spec reserves for
 *  it. `withLog` and the activity service both read `isError`, so a refusal is
 *  still logged as a failed call. */
export async function handleCallTool(
  backend: Backend,
  getTsHost: () => TsActorHost | null,
  name: string,
  args: Record<string, unknown>,
  getSpeech: SpeechProvider = NO_SPEECH,
  getVlm: VlmProvider = NO_VLM,
  peaksPathFor: PeaksPathProvider = NO_PEAKS_PATH,
  client?: string,
  compute?: ComputeCaller,
  captureMotifPng: MotifPngCapture = NO_MOTIF_CAPTURE,
): Promise<ServerResult> {
  const route = routeMcpTool(name)
  // Nothing the user can see is open: every project tool refuses before it
  // reaches a project (the startup placeholder, or the one the user closed).
  // Synchronous, so the ts route's commit prefix below is untouched; only the
  // refusal path awaits, to keep an unknown name the JSON-RPC error it is.
  if (noProjectOpen(getTsHost()) && !servesWithoutProject(name, args)) {
    if (!(await isKnownTool(backend, name))) throw new UnknownToolError(name)
    return noProjectOpenResult()
  }
  try {
    // LANDMINE: no `await` may precede this call — the 'ts' route commits inside
    // `dispatchTool`'s synchronous prefix, and `withLog`'s commit window closes
    // at the first await (see its window-integrity cases).
    return await dispatchTool(backend, getTsHost, route, name, args, getSpeech, getVlm, peaksPathFor, client, compute, captureMotifPng)
  } catch (e) {
    if (e instanceof ComputeCancelledError) return cancelledToolResult(e)
    if (e instanceof ExportValidationError || e instanceof ExportJobError) return toolErrorResult(exportRefusal(cannotDrawAs(e, name)))
    if (e instanceof UnknownToolError) throw e
    // The motif store's failures are the caller's — an unknown draft, an id
    // already installed — so a plain message there is `invalid_params`. A
    // compute or hybrid failure is not, unless it reads like an argument fault,
    // which `thrownToToolError` tells apart.
    return toolErrorResult(thrownToToolError(e, route === 'motif' ? 'invalid_params' : 'internal', name))
  }
}

/** True when a host is attached and the user has no project open. A host
 *  without the record (a test stub) is not gated. */
function noProjectOpen(tsHost: TsActorHost | null): boolean {
  return typeof tsHost?.openedProject === 'function' && tsHost.openedProject() === null
}

async function isKnownTool(backend: Backend, name: string): Promise<boolean> {
  if (EXPORT_TOOLS.has(name) || MCP_TOOLS.has(name) || HYBRID_TOOLS.has(name) || routeMcpTool(name) === 'motif') return true
  return (await rustCatalog(backend)).tools.some((t) => t.name === name)
}

async function dispatchTool(
  backend: Backend,
  getTsHost: () => TsActorHost | null,
  route: ReturnType<typeof routeMcpTool>,
  name: string,
  args: Record<string, unknown>,
  getSpeech: SpeechProvider,
  getVlm: VlmProvider,
  peaksPathFor: PeaksPathProvider,
  client: string | undefined,
  compute: ComputeCaller | undefined,
  captureMotifPng: MotifPngCapture,
): Promise<ServerResult> {
  const tsHost = getTsHost()
  if (route === 'export') {
    const definition = EXPORT_TOOL_DEFS.find(d => d.name === name);
    if (!definition) throw new UnknownToolError(name);
    const properties = definition.inputSchema.properties as Record<string,unknown>;
    const unknown = Object.keys(args).filter(key => !(key in properties));
    if (unknown.length) return toolErrorResult(unknownExportArguments(name, unknown));
    if (EXPORT_PRESET_TOOLS.has(name)) {
      if (!tsHost) throw new ExportJobError('export_unavailable', 'Export preset preferences are unavailable');
      const record = await runExportPresetTool(tsHost, name, args);
      return { content: [{ type: 'text', text: JSON.stringify(record) }], structuredContent: record } as ServerResult;
    }
    const jobs = tsHost?.exportJobs;
    if (!jobs) throw new ExportJobError('export_unavailable', 'Export jobs are unavailable');
    if (name === 'render_frames') return await renderFrames(backend, getTsHost, tsHost!, jobs, args);
    if (name === 'preview_filter') return await previewFilter(backend, getTsHost, tsHost!, jobs, args);
    if (name === 'analyze_look') { const record = await analyzeLookTool(backend, getTsHost, tsHost!, jobs, args); return { content: [{ type: 'text', text: JSON.stringify(record) }], structuredContent: record } as ServerResult; }
    for (const field of ['job_id','filename']) if (args[field] !== undefined && (typeof args[field] !== 'string' || !args[field])) throw new ExportJobError('invalid_params',`${field} must be a nonempty string`);
    if (['cancel_export','retry_export'].includes(name) && typeof args.job_id !== 'string') throw new ExportJobError('invalid_params','job_id is required');
    const result = name === 'get_export_options' ? await jobs.options(args.preset_id) as Record<string,unknown>
      : name === 'start_export' ? await jobs.start(args)
      : name === 'get_export_status' ? null
      : name === 'retry_export' ? await jobs.retry(args.job_id as string, args.filename as string | undefined)
      : await jobs.cancel(args.job_id as string);
    // One shape whatever was asked: `{ job }`, the job named, else the active
    // or most recent one, null only when no job has run this session.
    if (name === 'get_export_status') {
      const id = typeof args.job_id === 'string' ? args.job_id : undefined;
      if (args.wait_s !== undefined) {
        if (!Number.isInteger(args.wait_s) || (args.wait_s as number) < 0 || (args.wait_s as number) > EXPORT_STATUS_MAX_WAIT_S) throw new ExportJobError('invalid_params', `wait_s must be a whole number of seconds from 0 to ${EXPORT_STATUS_MAX_WAIT_S}`);
        await jobs.waitForStateChange(id, (args.wait_s as number) * 1000);
      }
      const job = id ? jobs.status(id) : jobs.latest();
      const answer = { job: job === null ? null : exportRecordForAgent(exportWire(job, true) as Record<string, unknown>) };
      return { content: [{ type: 'text', text: JSON.stringify(answer) }], structuredContent: answer } as ServerResult;
    }
    const record = (name === 'get_export_options' ? result : exportWire(result, true)) ?? {job:null};
    // An export is where unchecked work would leave the app: audit the root
    // unless its last audit is still fresh, and report — never block, in
    // attended mode (spec H1-D6, Q10).
    if (name === 'start_export' && tsHost?.audits) {
      const snap = tsHost.actor.snapshot(), taste = tsHost.taste?.() ?? null
      if (tsHost.audits.summary(snap, snap.root_id, taste).state !== 'fresh') { await tsHost.audits.prepare(snap); tsHost.audits.run(snap, snap.root_id, taste) }
      ;(record as Record<string, unknown>).audit = tsHost.audits.summary(snap, snap.root_id, taste)
    }
    const answer = exportRecordForAgent(record as Record<string, unknown>)
    return {content:[{type:'text',text:JSON.stringify(answer)}],structuredContent:answer} as ServerResult;
  }
  if (tsHost?.agent && (name === 'begin_agent_session' || name === 'end_agent_session')) {
    try {
      // Both arms read their args through the tool's own parser, so a refusal
      // reads the same whichever path reaches the service, and answer with
      // the record they committed like every other mutator.
      let result: Record<string, unknown>
      const active = tsHost.agent.snapshot().session
      if (name === 'begin_agent_session') {
        const p = mcpDef('begin_agent_session').parseDedicated!(args)
        // A session serves a brief that exists and is still the user's to
        // ask (ADR 0166): checked before anything begins, so a refusal leaves
        // no checkpoint, lock or takeover behind.
        const brief = p.brief as string | null
        // A repeat from the connection whose session already serves `brief`
        // returns that session, as any repeat does, even if the user closed or
        // deleted the brief since: the check is for beginning, not for holding.
        const repeat = brief !== null && active !== null && active.brief_id === brief && active.connection_id === tsHost.agent.currentCall()?.connection_id
        if (brief !== null && !repeat) {
          const found = tsHost.briefs?.store.get(brief)
          if (found === undefined) return toolErrorResult({ code: 'invalid_params', message: `no brief ${brief} — project://briefs lists them`, data: { error: 'BriefNotFound', field: 'brief' } })
          if (found.status === 'closed') return toolErrorResult({ code: 'invalid_request', message: `brief ${brief} is closed; the user closed it, so there is nothing to work on`, data: { error: 'BriefClosed', field: 'brief' } })
        }
        const session = tsHost.agent.begin(p.reason as string, { lock: p.lock as boolean | undefined, force: p.force as boolean, ...(brief !== null ? { brief } : {}) })
        result = { ...session, locked: tsHost.agent.locked() }
        // A takeover says whose work it closed.
        if (active !== null && active.id !== session.id) result.taken_over = tsHost.agent.snapshot().sessions.find((x) => x.id === active.id) ?? active
      } else {
        mcpDef('end_agent_session').parseDedicated!(args)
        // A handoff is of checked work (spec H1-D6). Agents that never ran the
        // audit ignored a reported `never` (bench 2026-10-21), so the app runs
        // it here when the last one is not fresh. Hard or warning findings the
        // agent has not seen keep its session open and come back to it
        // (`ended: false`); the next call, at a fresh audit, ends the session
        // whatever it found.
        if (active !== null && tsHost.audits && tsHost.agent.currentCall()?.connection_id === active.connection_id) {
          const snap = tsHost.actor.snapshot(), taste = tsHost.taste?.() ?? null
          if (tsHost.audits.summary(snap, snap.root_id, taste).state !== 'fresh') {
            await tsHost.audits.prepare(snap)
            const check = tsHost.audits.run(snap, snap.root_id, taste)
            if (check.counts.hard + check.counts.warning > 0) return toolRecord(heldForAudit(check)) as ServerResult
          }
        }
        // Answer with the session that ended (null when none was active).
        tsHost.agent.end('agent')
        result = { ended: active === null ? null : tsHost.agent.snapshot().sessions.find((x) => x.id === active.id) ?? active }
        // The client's open tacks that no longer point where they were made
        // to — the agent's last chance to fix or resolve them. Omitted when none.
        const review = active === null ? [] : tsHost.agent.tacks.toReview(active.client)
        if (review.length) result.tacks_to_review = review
        // Whether the work was checked after its last change — the app's
        // account, not the agent's (spec H1-D6). Omitted with no session.
        if (active !== null && tsHost.audits) {
          const snap = tsHost.actor.snapshot()
          result.audit = tsHost.audits.summary(snap, snap.root_id, tsHost.taste?.() ?? null)
        }
      }
      return toolRecord(result) as ServerResult
    } catch (e) {
      if (e instanceof AgentServiceError) return toolErrorResult(e.toJson())
      return toolErrorResult(thrownToToolError(e, 'internal', name))
    }
  }
  // Tacks are runtime review state beside the agent activity, not project
  // state (ADR 0115): the host's store answers, and nothing reaches the actor.
  if (tsHost?.agent && TACK_TOOLS.has(name)) return runTackTool(tsHost.agent.tacks, name, args)
  // Briefs are beside the project, outside history (ADR 0165): the host's
  // operations answer, and nothing reaches the actor.
  if (tsHost?.briefs && name === 'update_brief') {
    const call = tsHost.agent?.currentCall() ?? null
    const active = tsHost.agent?.snapshot().session ?? null
    const held = call !== null && active !== null && active.connection_id === call.connection_id ? { id: active.id, brief_id: active.brief_id ?? null } : null
    return runUpdateBrief(tsHost.briefs.operations, tsHost.actor.snapshot(), call, held, args)
  }
  // A pointer reads the project, the briefs beside it and the tacks beside
  // the agent activity (ADR 0168), so the host answers it, not the actor.
  if (tsHost && name === 'resolve_pointer') {
    return runResolvePointer({
      project: tsHost.actor.snapshot(),
      briefs: tsHost.briefs?.store ?? null,
      tacks: tsHost.agent?.tacks ?? null,
      readDescription: (mediaId) => readMediaDescription(backend, getTsHost, mediaId, getVlm),
    }, args)
  }
  // Moment search reads the cached descriptions beside the project text, so
  // the host answers it; a bare actor searches the text alone.
  if (tsHost && name === 'search_moments') {
    // One view of the describe settings for the whole search: reading the keys
    // once, and no answer mixing two views if a setting changes mid-search.
    let view: ReturnType<VlmProvider> | undefined
    const fixed: VlmProvider = () => (view ??= getVlm())
    return runSearchMoments(tsHost.actor.snapshot(), (mediaId, purpose) => readMediaDescription(backend, getTsHost, mediaId, fixed, purpose), args)
  }
  if (tsHost?.audits && name === 'check_composition') {
    try {
      const p = mcpDef('check_composition').parseDedicated!(args)
      const snap = tsHost.actor.snapshot()
      const compositionId = (p.composition_id as string | null) ?? snap.root_id
      if (!snap.compositions[compositionId]) return toolErrorResult({ code: 'invalid_params', message: `no composition ${compositionId} — project://compositions lists them` })
      await tsHost.audits.prepare(snap)
      return toolRecord(tsHost.audits.run(snap, compositionId, tsHost.taste?.() ?? null, (p.range as [number, number] | null) ?? undefined) as unknown as Record<string, unknown>) as ServerResult
    } catch (e) {
      if (e instanceof McpArgError) return toolErrorResult(e.toJson())
      throw e
    }
  }
  if (name === 'read_project' && args.view === 'skill') {
    const p = mcpDef('read_project').parseDedicated!(args)
    return readSkillView(p.path as string) as unknown as ServerResult
  }
  if (tsHost?.agent && name === 'read_project' && args.view === 'tacks') {
    const p = mcpDef('read_project').parseDedicated!(args)
    return readTacksView(tsHost.agent.tacks, p.composition_id as string | null)
  }
  if (tsHost?.briefs && name === 'read_project' && args.view === 'briefs') {
    const p = mcpDef('read_project').parseDedicated!(args)
    return readBriefsView(tsHost.briefs.store, tsHost.actor.snapshot(), p.composition_id as string | null)
  }
  if (tsHost) {
    // Opening swaps the actor's whole state and moves the editor with it, so
    // the host runs these, not the actor (`projectTools.ts`).
    if (PROJECT_TOOLS.has(name) && tsHost.projects) return runProjectTool(tsHost, name, args)
    // The session view lives in the host's activity service, not the actor, so
    // it is answered here — the same record `project://session` serves.
    if (name === 'read_project' && args.view === 'taste' && tsHost.taste) {
      return toolRecord(tsHost.taste() as unknown as Record<string, unknown>) as unknown as ServerResult
    }
    if (name === 'read_project' && args.view === 'session' && tsHost.agent) {
      return toolRecord(sessionView(tsHost)) as unknown as ServerResult
    }
    // The effects vocabulary is a catalog, not project state, so it is answered
    // here — the same record `effects://catalog` serves.
    if (name === 'read_project' && args.view === 'effects') {
      return toolRecord(effectsCatalogView(noProjectOpen(tsHost) ? undefined : tsHost.actor.snapshot().filters)) as unknown as ServerResult
    }
    // The two picture views for a client without resources: served by the same
    // Rust reader `media://{id}/thumbnail` and `media://{id}/frame/{src_us}` use,
    // and answered as an IMAGE content block, which is what a model can look at.
    // A derivative not yet generated refuses with the reader's own hint.
    if (name === 'read_project' && (args.view === 'media_thumbnail' || args.view === 'media_frame')) {
      const p = mcpDef('read_project').parseDedicated!(args)
      const uri = p.view === 'media_frame' ? `media://${p.id as string}/frame/${p.src_us as number}` : `media://${p.id as string}/thumbnail`
      // The resource reader answers a missing id with the resource vocabulary
      // (`not_found`, which over tools means "no such tool"); as a tool call it
      // is a bad argument, and the reader's own sentence says which.
      // A derivative still being generated is not a bad id: it keeps the
      // reader's typed `DerivativeNotReady` and its retry hint.
      let res: ServerResult
      try { res = await handleReadResource(backend, () => tsHost, uri, getVlm) }
      catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        const data = (e as { data?: { error?: unknown } } | null)?.data
        if (data?.error === 'DerivativeNotReady') return toolErrorResult({ code: 'invalid_request', message, data })
        throw new McpArgError(message, 'id')
      }
      const first = (res as { contents?: Array<{ blob?: string; text?: string; mimeType?: string }> }).contents?.[0]
      if (first?.blob) return { content: [{ type: 'image', data: first.blob, mimeType: first.mimeType ?? 'image/jpeg' }] } as unknown as ServerResult
      return { content: [{ type: 'text', text: first?.text ?? '' }] } as unknown as ServerResult
    }
    if (route === 'ts') {
      const r = tsHost.mcpCall(name, JSON.stringify(args), client)
      if (!r.ok) {
        if (r.error.code === 'not_found') throw new UnknownToolError(name)
        return toolErrorResult(historyLockedRefusal(r.error, tsHost))
      }
      return r.result as unknown as ServerResult
    }
    // The app filter library (ADR 0177): a folder beside the app; only the
    // writes into it or into the project wait out an export.
    if (LIBRARY_TOOLS.has(name)) {
      if (name === 'save_to_library' || name === 'use_from_library') tsHost.exportJobs?.assertWritable()
      return runLibraryTool(name, args, libraryHost(tsHost, mcpActor(client)))
    }
    if (route === 'hybrid') {
      tsHost.exportJobs?.assertWritable()
      const refused = await refuseBadArgs(backend, name, args)
      if (refused) return refused
      // Every commit the hybrid makes records as this call's agent: `by` rides
      // each synchronous dispatch, so a second hybrid in flight cannot cross it.
      const by = mcpActor(client)
      // An import answers its outcome over the committed media record; the
      // importer is the host's, so it joins imports of the same file in flight.
      // Every path is checked by name before any is imported, so a typo in
      // the fifth refuses the batch with nothing written; then one import per
      // path, in order, each answered with its pooled record.
      if (name === 'import_media') {
        const paths = args.paths as string[]
        if (new Set(paths).size !== paths.length) throw new McpArgError('paths names a file twice', 'paths')
        paths.forEach((p, i) => tsHost.mediaImporter.checkPath(p, `paths[${i}]`))
        const media: Array<Record<string, unknown>> = []
        for (const p of paths) media.push(importRecord(await tsHost.mediaImporter.ensureImported(p, { by }), tsHost.actor.snapshot()))
        return toolRecord({ media }) as unknown as ServerResult
      }
      // A LUT from text (ADR 0175): checked by parseDedicated above, staged
      // under a safe name, then imported like any file.
      if (name === 'create_lut') {
        const a = mcpDef(name).parseDedicated!(args) as { cube_text: string; name: string }
        const outcome = await tsHost.mediaImporter.importGenerated(`${a.name}.cube`, a.cube_text, { by })
        return toolRecord(importRecord(outcome, tsHost.actor.snapshot())) as unknown as ServerResult
      }
      // A project filter (ADR 0174): its source compiles before the actor
      // writes it, so a filter that does not compile is never stored by MCP.
      if (name === 'create_filter' || name === 'update_filter') {
        const a = mcpDef(name).parseDedicated!(args) as { filter_id?: string; source_wgsl?: string; params?: Record<string, FilterParamDef> }
        // The project's filter cap, before the compile is spent (the actor
        // checks it again on write).
        if (name === 'create_filter' && Object.keys(tsHost.actor.snapshot().filters).length >= FILTERS_MAX) throw new McpArgError(`a project holds at most ${FILTERS_MAX} filters — delete_filter one it no longer uses`, 'source_wgsl')
        if (a.source_wgsl !== undefined || a.params !== undefined) {
          const filters = tsHost.actor.snapshot().filters
          const stored = a.filter_id !== undefined && Object.hasOwn(filters, a.filter_id) ? filters[a.filter_id] : undefined
          if (a.filter_id !== undefined && !stored) throw new McpArgError(`unknown filter '${a.filter_id}' — effects://catalog lists the project's filters`, 'filter_id')
          // What the compile is checked against: this project, and for an
          // update the stored half of the pair. A write after the compile
          // lands only if both are still as they were.
          const stillCurrent = captureImportSession(tsHost.hybridDeps)
          const version = stored ? filterVersionKey(stored.source_wgsl, stored.params) : null
          const refused = await filterCompileRefusal(a.source_wgsl ?? stored!.source_wgsl, a.params ?? stored!.params)
          if (refused) return refused
          const changed = () => new ExportJobError('project_changed', `${name}: the project was closed or replaced while the source compiled; nothing was written`)
          try { stillCurrent() } catch { throw changed() }
          if (tsHost.openedProject?.() === null || tsHost.projectOperationPending?.()) throw changed()
          tsHost.exportJobs?.assertWritable()
          if (a.filter_id !== undefined) {
            const now = tsHost.actor.snapshot().filters
            const cur = Object.hasOwn(now, a.filter_id) ? now[a.filter_id]! : null
            if (!cur || filterVersionKey(cur.source_wgsl, cur.params) !== version) throw new McpArgError(`filter '${a.filter_id}' changed while this revision compiled — read effects://catalog and send it again`, 'filter_id')
          }
        }
        const r = tsHost.actor.mcpCall(name, JSON.stringify(args), client)
        if (!r.ok) return toolErrorResult(historyLockedRefusal(r.error, tsHost))
        return r.result as unknown as ServerResult
      }
      // A colour transfer from a reference, baked to a LUT and applied
      // (ADR 0175): pictures through the export-path renderer.
      if (name === 'match_look') {
        const jobs = tsHost.exportJobs
        if (!jobs) throw new ExportJobError('export_unavailable', 'Frame rendering is unavailable')
        const a = mcpDef(name).parseDedicated!(args) as unknown as MatchLookArgs
        // The project this call began on: a write after the pictures lands
        // only if it is still the open one and no export has started since.
        const stillCurrent = captureImportSession(tsHost.hybridDeps)
        let record
        try { record = await matchLook(a, {
          snapshot: () => tsHost.actor.snapshot(),
          sourceImage: (media, src) => sourceFrameImage(backend, getTsHost, tsHost, media, src, decodeJpeg, 'match_look'),
          timelineImages: async (times, width, off) => {
            const r = await jobs.renderStills({ times_us: times, width, sheet: false, ...(off ? { disabled_effect_ids: off } : {}) })
            return Promise.all(r.frames.map(async (f) => ({ t_us: f.t_us, image: await decodeJpeg(f.jpeg!) })))
          },
          assertCurrent: () => {
            const changed = () => new ExportJobError('project_changed', 'match_look: the project was closed or replaced while its frames rendered; nothing more was written')
            try { stillCurrent() } catch { throw changed() }
            if (tsHost.openedProject?.() === null || tsHost.projectOperationPending?.()) throw changed()
            jobs.assertWritable()
          },
          importGenerated: (file, text) => tsHost.mediaImporter.importGenerated(file, text, { by }),
          mcpCall: (tool, json) => tsHost.actor.mcpCall(tool, json, client),
        }) } catch (e) { if (e instanceof MatchLookRefusal) return toolErrorResult(e.json); throw e }
        return toolRecord(record) as unknown as ServerResult
      }
      // Native-compute → TS-write.
      const hybridActor = tsHost.hybridDeps.actor
      const deps = { ...tsHost.hybridDeps, actor: { ...hybridActor, dispatch: (c: string, a: Record<string, unknown>) => hybridActor.dispatch(c, a, by) } }
      return shapeHybridResult(await runHybrid(name, args, deps)) as unknown as ServerResult
    }
    if (route === 'motif') {
      // Catalog-read + authoring + install, served in TS. The raw value
      // is shaped to the Rust-faithful ToolResult (list_motifs strips html, etc.).
      const refused = await refuseBadArgs(backend, name, args)
      if (refused) return refused
      const raw = tsHost.motifTool(name, args)
      return shapeMotifMcpResult(name, raw, args) as unknown as ServerResult
    }
    // Clip compute routes to 'rust', but the Rust core holds no state — the
    // slice is resolved here from the actor and forwarded.
    //
    // Two-slice compute (compare_frames) resolves BOTH nested { a, b } clip
    // slices. Kept separate from the single-slice call below, which reads a
    // top-level `layer_id`.
    if (name === 'analyze_audio') {
      const refused = await refuseBadArgs(backend, name, args)
      if (refused) return refused
      // Source analysis deliberately reaches the imported media outside any
      // layer trim; only the actor may supply the trusted media record.
      const media = tsHost.actor.snapshot().media_pool[args.media_id as string] ?? null
      const unheld = await refuseUnheldSources(tsHost, name, [media])
      if (unheld) return unheld
      return unwrapToolEnvelope(await backend.mcpCallTool(name, JSON.stringify({ ...args, media })), name)
    }
    if (TWO_SLICE_TOOLS.has(name)) {
      const refused = await refuseBadArgs(backend, name, args)
      if (refused) return refused
      const merged = resolveTwoSliceArgs(args, tsHost.actor.snapshot())
      const unheld = await refuseUnheldSources(tsHost, name, [(merged.a as { media?: unknown }).media, (merged.b as { media?: unknown }).media])
      if (unheld) return unheld
      return unwrapToolEnvelope(await backend.mcpCallTool(name, JSON.stringify(merged)), name)
    }
    if (name === 'transcribe_clip') {
      const refused = await refuseBadArgs(backend, name, args)
      if (refused) return refused
      return transcribeLayers(backend, tsHost, args, getSpeech, getVlm, peaksPathFor, compute)
    }
    if (CLIP_SLICE_TOOLS.has(name)) {
      const refused = await refuseBadArgs(backend, name, args)
      if (refused) return refused
      // Throws the SDK-shaped envelope error for the renderer's sake; the outer
      // catch maps its code back onto an `isError` result for the agent.
      return callClipComputeTool(backend, tsHost, name, args, getSpeech, getVlm, peaksPathFor, compute)
    }
    // route === 'rust' → fall through (other reads are served by the backend).
  }
  if (name === 'preview_motif') {
    const a = args as { motif_id: string; local_t_s: number[]; props?: unknown; expected_revision?: string; width?: number | null; height?: number | null }
    // The schema check every motif tool runs: `motif_id` and 1–24 times
    // present and typed, an argument it does not take named, all together.
    const unknown = Object.keys(args).filter((k) => !PREVIEW_MOTIF_ARGS.has(k))
    if (unknown.length) return toolErrorResult({ code: 'invalid_params', message: `preview_motif does not take ${unknown.join(', ')}; it takes motif_id and local_t_s (1–24 seconds from the Motif's start), with optional props, width, height and expected_revision`, data: { field: unknown[0] } })
    const refused = await refuseBadArgs(backend, name, args)
    if (refused) return refused
    if (a.local_t_s.length < 1 || a.local_t_s.length > PREVIEW_MAX_FRAMES || a.local_t_s.some((t) => typeof t !== 'number' || !Number.isFinite(t) || t < 0))
      return toolErrorResult({ code: 'invalid_params', message: `preview_motif: local_t_s must be 1–${PREVIEW_MAX_FRAMES} non-negative seconds from the Motif's start, got ${JSON.stringify(a.local_t_s).slice(0, 80)}`, data: { field: 'local_t_s' } })
    const motifId = a.motif_id
    // One Motif read: its manifest serves the canvas size and the props
    // defaults, and only this draft's linked folder is synced (not every
    // linked draft's, as a catalog listing would). A bare-core call (no host)
    // has no store to ask: 480 is its floor and the props go through as sent.
    let entry: { manifest: Manifest; revision: string; diagnostic?: string } | undefined
    if (tsHost) {
      try { entry = tsHost.motifTool('read_motif', { motif_id: motifId }) as typeof entry }
      catch (e) {
        if (/unknown motif id/i.test(String(e))) return toolErrorResult({ code: 'invalid_params', message: `unknown Motif id '${motifId}' — list_motifs reports the built-in, installed and draft ids`, data: { error: 'MotifNotFound', id: motifId } })
        throw e
      }
      if (!entry) return toolErrorResult({ code: 'invalid_params', message: `unknown Motif id '${motifId}' — list_motifs reports the built-in, installed and draft ids`, data: { error: 'MotifNotFound', id: motifId } })
      if (entry.diagnostic) return toolErrorResult({ code: 'invalid_params', message: entry.diagnostic })
      if (a.expected_revision && a.expected_revision !== entry.revision) return toolErrorResult({ code: 'invalid_params', message: `Motif revision conflict: the current revision is ${entry.revision}; preview without expected_revision, or read it again`, data: { error: 'RevisionConflict', current_revision: entry.revision } })
    }
    // Props canonicalised against the manifest exactly as `add_layers` does:
    // missing keys take the schema defaults (a lower third previews WITH its
    // text), an unknown key is refused naming it.
    let props: Record<string, unknown> = (a.props ?? {}) as Record<string, unknown>
    if (entry) {
      try {
        props = canonicalizeProps(entry.manifest, a.props ?? null)
        const media = mediaPropProblem(entry.manifest.props_schema, props, tsHost?.actor.snapshot().media_pool ?? {})
        if (media) throw new MotifPropError(media)
      }
      catch (e) { if (e instanceof MotifPropError) return toolErrorResult({ code: 'invalid_params', message: `invalid props for '${motifId}': ${e.detail} — list_motifs reports its props_schema` }); throw e }
    }
    // meta.fps names the open project's root-composition rate, so a Motif
    // reading it renders the same frame an in-project capture would. No project
    // open → the fields stay unset and the capture falls back to 30.
    const snap = tsHost?.actor.snapshot()
    const rootFps = snap?.compositions?.[snap.root_id]?.fps
    // The page always renders at the Motif's own canvas, as a placed layer
    // does; width/height only bound each frame, which keeps the aspect ratio
    // (a smaller viewport would crop the page to its top-left corner, and
    // agents read that as a broken Motif). Upscaling stops at 2×. With no
    // bound a frame is 640 wide, as `render_frames` draws its sheet.
    const [canvasW, canvasH] = entry?.manifest.size ?? [a.width ?? 480, a.height ?? 480]
    const bounds = a.width == null && a.height == null ? { width: PREVIEW_FRAME_WIDTH, height: null } : { width: a.width ?? null, height: a.height ?? null }
    const fits = [bounds.width != null ? bounds.width / canvasW : null, bounds.height != null ? bounds.height / canvasH : null].filter((f): f is number => f !== null)
    const scale = Math.min(2, ...fits)
    const frames: Array<{ tSec: number; png: Uint8Array }> = []
    for (const tSec of a.local_t_s) {
      const b64 = await captureMotifPng({
        motifId, tSec, propsJson: JSON.stringify(props),
        width: canvasW, height: canvasH, scale, contentHash: entry?.revision ?? '',
        ...(rootFps ? { fpsNum: rootFps.num, fpsDen: rootFps.den } : {}),
      }, { priority: 'background' })
      frames.push({ tSec, png: new Uint8Array(Buffer.from(b64, 'base64')) })
    }
    const sheet = composeMotifSheet(frames)
    const image = [Math.round(canvasW * scale), Math.round(canvasH * scale)]
    const record = { motif_id: motifId, revision: entry?.revision, canvas: [canvasW, canvasH], image, local_t_s: a.local_t_s, sheet: { width: sheet.width, height: sheet.height, columns: sheet.columns } }
    return { content: [{ type: 'image', data: Buffer.from(sheet.png).toString('base64'), mimeType: 'image/png' }, { type: 'text', text: JSON.stringify(record) }] } as unknown as ServerResult
  }
  // Decided HERE, from the catalog this process advertises, rather than left to
  // the backend's `not_found` envelope: the name is known or it is not, and a
  // malformed request should not cost a native round trip to say so. A TS tool
  // is known even with no host (the bare-core forward the tests exercise).
  if (!MCP_TOOLS.has(name) && !(await rustCatalog(backend)).tools.some((t) => t.name === name)) throw new UnknownToolError(name)
  const refused = await refuseBadArgs(backend, name, args)
  if (refused) return refused
  return unwrapToolEnvelope(await backend.mcpCallTool(name, JSON.stringify(args)), name)
}

/** A job record as an agent reads it: a failed job's `error.message` comes
 *  from the renderer and may carry IPC or admission text, which is said in
 *  the error model's words here (`faultText.ts`). The job service and the
 *  Export panel keep the raw text. */
function exportRecordForAgent(record: Record<string, unknown>): Record<string, unknown> {
  const error = record.error as { message?: unknown } | undefined
  if (!error || typeof error.message !== 'string') return record
  // A failure of a known family carries its variant and data, as a refusal
  // does: a busy budget names its holders and when to retry.
  const fault = describeFault(error.message)
  return { ...record, error: { ...error, message: fault.message, ...(fault.error ? { error: fault.error, ...fault.data } : {}) } }
}

/** `HistoryLocked` with its holder, which only the host knows: the work
 *  session that took the lock. Its own connection is never refused (the lock
 *  exempts it), so the caller here is someone else, told to wait or ask the
 *  user — never to clear another session's lock. */
function historyLockedRefusal(err: McpToolErrorJson, tsHost: TsActorHost): McpToolErrorJson {
  const data = err.data as { error?: unknown; reason?: unknown } | undefined
  if (data?.error !== 'HistoryLocked' || !tsHost.agent) return err
  const holder = tsHost.agent.lockHolder()
  if (!holder) return err
  return { ...err, message: `${err.message} — the lock is held by ${holder.client} (connection ${holder.connection_id.slice(0, 8)}…); read_project { view: "session" } shows its work session`, data: { ...data, holder } }
}

/** `project://session` / `read_project { view: "session" }`: who holds the work
 *  session, so an agent refused with `AgentSessionBusy` can see the holder, its
 *  reason and its age before deciding to wait or to take over. `sessions` is the
 *  recent history the panel keeps; `lock_reason` is the history lock. `project`
 *  is the project the user has open (null on the start screen), with the Recents
 *  list and default parent folder `open_project` / `create_project` draw on.
 *  `project_id` is the open project's, what a pointer names (ADR 0168).
 *  The resource defs themselves live in `hostResources.ts`. */
export function sessionView(host: Pick<TsActorHost, 'agent'> & Partial<Pick<TsActorHost, 'projectStatus' | 'actor' | 'openedProject'>>): Record<string, unknown> {
  const snap = host.agent.snapshot()
  return {
    active: snap.session, sessions: snap.sessions.slice(-10), lock_reason: snap.lock_reason,
    // The open project's id, so a pasted pointer can be checked against it
    // before it is resolved (ADR 0168); null on the start screen.
    project_id: host.actor === undefined || noProjectOpen(host as TsActorHost) ? null : host.actor.snapshot().project_id,
    ...(host.projectStatus ? host.projectStatus() : {}),
  }
}

/** A still's thumbnail, 640 px wide, as base64 JPEG; null where Electron's
 *  decoder cannot read it (or outside Electron). */
async function stillThumbnail(file: string): Promise<string | null> {
  try {
    const { nativeImage } = await import('electron')
    const img = nativeImage?.createFromPath(file)
    if (!img || img.isEmpty()) return null
    const { width } = img.getSize()
    return (width > 640 ? img.resize({ width: 640, quality: 'good' }) : img).toJPEG(85).toString('base64')
  } catch { return null }
}

/** ReadResource routing (tsHost present): project:// state views served in TS from
 *  the actor (sole state owner); the Rust-compute resources (project://compiled,
 *  media://*, composition://meter) forwarded to the backend with an injected
 *  slice. */
export async function handleReadResource(
  backend: Backend,
  getTsHost: () => TsActorHost | null,
  uri: string,
  getVlm: VlmProvider = NO_VLM,
): Promise<ServerResult> {
  // The skill is the app's, not the project's: no project gate, no host needed.
  if (isSkillUri(uri)) return readSkillResource(uri) as unknown as ServerResult
  const tsHost = getTsHost()
  if (tsHost) {
    if (uri === 'project://session' && tsHost.agent) {
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(sessionView(tsHost), null, 2) }] } as unknown as ServerResult
    }
    if (uri === 'project://taste' && tsHost.taste) {
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(tsHost.taste(), null, 2) }] } as unknown as ServerResult
    }
    if (uri === 'effects://catalog') {
      // With a project open, its own filters are kinds too (ADR 0174).
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(effectsCatalogView(noProjectOpen(tsHost) ? undefined : tsHost.actor.snapshot().filters), null, 2) }] } as unknown as ServerResult
    }
    if (uri === 'filters://library') {
      const listing = tsHost.filterLibrary ? await libraryListing(tsHost.filterLibrary) : { entries: [] }
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(listing, null, 2) }] } as unknown as ServerResult
    }
    if (uri === 'motifs://current') {
      const raw = tsHost.motifTool('list_motifs', {}) as Array<Record<string, unknown>>
      const list = raw.map(agentMotifRow)
      return { contents: [{ uri: 'motifs://current', mimeType: 'application/json', text: JSON.stringify(list) }] } as unknown as ServerResult
    }
    // A resource read has no isError slot, so the start-screen refusal is the
    // protocol error, with the same text the tools answer.
    if (noProjectOpen(tsHost) && !APP_SCOPE_RESOURCES.has(uri)) throw new McpError(ErrorCode.InvalidRequest, NO_PROJECT_OPEN_MESSAGE)
    if (tsHost.agent && isTacksUri(uri)) return readTacksResource(tsHost.agent.tacks, uri)
    if (tsHost.briefs && isBriefsUri(uri)) return readBriefsResource(tsHost.briefs.store, tsHost.actor.snapshot(), uri)
    const changesOf = briefChangesId(uri)
    if (tsHost.briefs && tsHost.agent && changesOf !== null) {
      return readBriefChangesResource(tsHost.briefs.store, tsHost.agent, (ids, reverting) => tsHost.actor.reviewSessions(ids, reverting), uri, changesOf)
    }
    const served = serveProjectResource(uri, tsHost.actor)
    if (served) return served
    // A still has no thumbnail job (thumbnails are a video derivative), so its
    // thumbnail is the picture itself, scaled down here; the ffmpeg frame read
    // is the fallback, since its fast seek reads no frame from some JPEGs.
    const still = /^media:\/\/([^/]+)\/thumbnail$/.exec(uri)
    const stillItem = still ? tsHost.actor.snapshot().media_pool[still[1]!] : undefined
    if (still && stillItem?.kind === 'Image') {
      const jpeg = await stillThumbnail(stillItem.path_abs)
      if (jpeg) return { contents: [{ uri, mimeType: 'image/jpeg', blob: jpeg }] } as unknown as ServerResult
      const res = await handleReadResource(backend, getTsHost, `media://${still[1]!}/frame/0`, getVlm) as unknown as { contents?: Array<Record<string, unknown>> }
      return { ...res, contents: (res.contents ?? []).map((c) => ({ ...c, uri })) } as unknown as ServerResult
    }
    // project://compiled / media://* / composition://meter stay Rust compute —
    // inject the project / MediaItem / nothing the stateless reader now needs.
    const vlm = getVlm()
    const injection = buildResourceInjection(uri, tsHost.actor.snapshot(), vlm.config, {
      language: vlm.language,
      fps: vlm.fps,
      focus: vlm.focus,
      // The preference too, and for the same reason the other three ride along:
      // the backend it resolves and that backend's model label are hashed into
      // the description cache key, so a read that walked the plain availability
      // order would answer out of a view no gesture ever writes.
      preferred: vlm.preferred,
    })
    return unwrap(await backend.mcpReadResource(uri, injection)) as ServerResult
  }
  return unwrap(await backend.mcpReadResource(uri)) as ServerResult
}

/** Collect the `ChangeEvent`s one MCP call commits, so its log row can carry the
 *  change summary the history panel renders instead of the mechanical tool name.
 *  The window is opened and closed by `withLog`, which owns the timing that makes
 *  it exclusive.
 *
 *  `close()` unsubscribes FIRST, so a throw while folding the row still ends the
 *  collection. Several commits fold to the LAST summary plus a count: the row is
 *  one line, and the last change is the one the call ended on.
 *
 *  The label key is read back out of history rather than widened onto
 *  `ChangeEvent`, which would ripple through `mapChangeEvent` into the renderer
 *  bridge for no gain. Matched by `op_id`, never by position: a commit that never
 *  reaches history — `undo`, `restore_checkpoint` and the rest of
 *  `broadcastUnrecorded` — must not borrow the key of whatever sits on top of the
 *  stack. Those legitimately have no key and carry their summary text alone. */
function openCommitWindow(actor: ActorHandle): McpCommitWindow {
  const collected: ChangeEvent[] = []
  const stopCollecting = actor.subscribe((e) => { collected.push(e) })
  return {
    close: () => {
      stopCollecting()
      const last = collected[collected.length - 1]
      if (last === undefined) return null
      const recorded = actor.historyView(1).ops.find((o) => o.op_id === last.op_id)
      const row: McpRowSummary = { message: last.summary, commits: collected.length }
      if (recorded?.label_key !== undefined) row.i18n_key = recorded.label_key
      if (recorded?.label_args !== undefined) row.i18n_args = recorded.label_args
      return row
    },
  }
}

/** One media frame as a `data:` URL the renderer can put straight in an `img`
 *  src, read through the SAME `media://{id}/frame/{src_us}` resource an agent
 *  reads: Rust extracts the frame once and caches it per `(file_hash, t_us)`,
 *  so the shot-review surface's cover frames cost one extract each however
 *  often they are re-shown.
 *
 *  Exported for the renderer's frame channel (`index.ts`), the way
 *  `callClipComputeTool` is — a second extraction call site would be a second
 *  cache key convention waiting to disagree with this one.
 *
 *  `t_us` is truncated because the resource path parses an integer; a
 *  fractional microsecond would be refused as a malformed URI rather than
 *  rounded. */
/** Where `render_frames` and `analyze_look` look on the timeline: given
 *  times, or beats sampled over their spans (`frameSamples.ts`). */
async function timelineSamples(backend: Backend, getTsHost: () => TsActorHost | null, tsHost: TsActorHost, times: unknown, ids: unknown, maxTimes: number): Promise<Array<{ t_us: number; layer_id?: string; why?: string }>> {
  if (ids !== undefined) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 12 || ids.some((x) => typeof x !== 'string' || !x)) throw new ExportJobError('invalid_params', 'layer_ids must be 1 to 12 layer ids')
    const snap = tsHost.actor.snapshot()
    const root = snap.compositions[snap.root_id]!
    const media = new Set(root.tracks.filter((t) => t.role === 'ARoll').flatMap((t) => t.layers).map((l) => (l.params.kind === 'VideoClip' ? l.params.media : null)).filter((m): m is string => !!m))
    const shots = new Map<string, number[] | null>()
    for (const m of media) {
      const res = await handleReadResource(backend, getTsHost, `media://${m}/analysis`).catch(() => null)
      const text = (res as { contents?: Array<{ text?: string }> } | null)?.contents?.[0]?.text
      try { shots.set(m, text ? (JSON.parse(text) as { shots?: Array<{ src_start_us: number }> }).shots?.map((s) => s.src_start_us) ?? null : null) } catch { shots.set(m, null) }
    }
    let samples: Array<{ t_us: number; layer_id?: string; why?: string }>
    try { samples = beatSamples(snap, ids as string[], (m) => shots.get(m) ?? null) } catch (e) { throw new ExportJobError('invalid_params', (e as Error).message) }
    return samples.slice(0, maxTimes)
  }
  if (!Array.isArray(times) || !times.length || times.length > maxTimes || times.some((t) => !Number.isInteger(t) || (t as number) < 0)) throw new ExportJobError('invalid_params', `t_us must be 1 to ${maxTimes} non-negative integers`)
  return (times as number[]).map((t_us) => ({ t_us }))
}

function parseWithout(without: unknown, tool: string): ['effects'] | undefined {
  if (without !== undefined && (!Array.isArray(without) || without.length !== 1 || without[0] !== 'effects')) throw new ExportJobError('invalid_params', `without must be ["effects"]: effects are the one thing ${tool} can skip`)
  return without === undefined ? undefined : ['effects']
}

function parseRect(rect: unknown): NormRect | undefined {
  if (rect === undefined) return undefined
  if (rect !== null && typeof rect === 'object' && Object.keys(rect).some((k) => !['x', 'y', 'w', 'h'].includes(k))) throw new ExportJobError('invalid_params', 'rect takes only x, y, w and h')
  if (!isNormRect(rect)) throw new ExportJobError('invalid_params', 'rect must be { x, y, w, h } in 0..1 with w, h > 0, inside the frame (x + w <= 1, y + h <= 1)')
  const { x, y, w, h } = rect
  return { x, y, w, h }
}

/** `render_frames { compare }`: the effect ids the "before" side switches
 *  off: every enabled effect on the layer, or the listed ones (which must be
 *  the layer's own). */
function compareEffectIds(tsHost: TsActorHost, compare: unknown): { layer_id: string; effect_ids: string[] } {
  const c = compare as { layer_id?: unknown; without?: unknown } | null
  if (!c || typeof c !== 'object' || typeof c.layer_id !== 'string' || !c.layer_id || Object.keys(c).some((k) => k !== 'layer_id' && k !== 'without')) throw new ExportJobError('invalid_params', 'compare must be { layer_id, without: "effects" | [effect ids] }')
  const snap = tsHost.actor.snapshot()
  const layer = Object.values(snap.compositions).flatMap((comp) => comp.tracks.flatMap((t) => t.layers)).find((l) => l.id === c.layer_id)
  if (!layer) throw new ExportJobError('invalid_params', `compare.layer_id ${c.layer_id} is not a layer of this project; read project://tracks for ids`)
  if (c.without === 'effects') {
    const ids = layer.effects.filter((e) => e.enabled).map((e) => e.id)
    if (!ids.length) throw new ExportJobError('invalid_params', `layer ${layer.id} has no enabled effects to compare`)
    return { layer_id: layer.id, effect_ids: ids }
  }
  if (!Array.isArray(c.without) || !c.without.length || c.without.some((x) => typeof x !== 'string')) throw new ExportJobError('invalid_params', 'compare.without must be "effects" or a nonempty list of effect ids')
  const own = new Set(layer.effects.map((e) => e.id))
  const foreign = (c.without as string[]).filter((id) => !own.has(id))
  if (foreign.length) throw new ExportJobError('invalid_params', `compare.without names effects that are not on layer ${layer.id}: ${foreign.join(', ')}`)
  return { layer_id: layer.id, effect_ids: [...new Set(c.without as string[])] }
}

/** What the library tools need of the host (`libraryTools.ts`). */
function libraryHost(tsHost: TsActorHost, by: Actor): LibraryToolHost {
  return {
    library: tsHost.filterLibrary ?? null,
    snapshot: () => (noProjectOpen(tsHost) ? null : tsHost.actor.snapshot()),
    compile: (source, params) => filterCompileRefusal(source, params),
    lutText: (id) => readPooledLutText(tsHost.actor.snapshot(), id, (item) => tsHost.poolFiles.settle(item)),
    importLut: async (file, text) => (await tsHost.mediaImporter.importGenerated(`${lutFileStem(file.replace(/\.cube$/i, ''))}.cube`, text, { by })).mediaId,
    stillCurrent: () => {
      const session = captureImportSession(tsHost.hybridDeps)
      return () => {
        const changed = () => new ExportJobError('project_changed', 'the project was closed or replaced while the library call ran; nothing more was written')
        try { session() } catch { throw changed() }
        if (tsHost.openedProject?.() === null || tsHost.projectOperationPending?.()) throw changed()
        tsHost.exportJobs?.assertWritable()
      }
    },
    importEntry: (entry, luts) => tsHost.actor.importLibraryEntry(entry, luts, by),
    refusal: (e) => historyLockedRefusal(e, tsHost),
  }
}

/** The tools the Filters panel runs (`filters_ui`): the look and library
 *  tools and `add_effect` (a LUT with its table in one step), recorded as the
 *  user, and a filter's source for the read-only view. */
const FILTERS_UI_TOOLS = new Set(['add_effect', 'list_looks', 'save_look', 'apply_look', 'delete_look', 'list_library', 'save_to_library', 'use_from_library', 'delete_from_library', 'filter_source', 'library_thumbnail'])
const FILTERS_UI_WRITES = new Set(['add_effect', 'save_look', 'apply_look', 'delete_look', 'use_from_library'])

/** The Filters panel's `filters_ui { tool, args }`: the tool's record, or a
 *  throw whose message is the refusal's own sentence. */
export async function runFiltersUiTool(tsHost: TsActorHost, input: { tool?: unknown; args?: unknown }): Promise<unknown> {
  const tool = typeof input.tool === 'string' ? input.tool : ''
  if (!FILTERS_UI_TOOLS.has(tool)) throw new Error(`filters_ui: unknown tool '${tool}'`)
  let args = (typeof input.args === 'object' && input.args !== null && !Array.isArray(input.args) ? input.args : {}) as Record<string, unknown>
  const libraryOnly = tool === 'list_library' || tool === 'delete_from_library' || tool === 'library_thumbnail'
  if (!libraryOnly && noProjectOpen(tsHost)) throw new Error(NO_PROJECT_OPEN_MESSAGE)
  // A project being opened, switched or closed still answers openedProject()
  // with the old one: a write now would land in the project on its way out.
  if (!libraryOnly && tsHost.projectOperationPending?.()) throw new Error('Project is changing; retry after it finishes')
  if (FILTERS_UI_WRITES.has(tool) || tool === 'save_to_library') tsHost.exportJobs?.assertWritable()
  if (tool === 'filter_source') {
    const id = typeof args.filter_id === 'string' ? args.filter_id : ''
    const f = Object.hasOwn(tsHost.actor.snapshot().filters, id) ? tsHost.actor.snapshot().filters[id]! : null
    if (!f) throw new Error(`unknown filter '${id}'`)
    return { filter_id: id, name: f.name, source_wgsl: f.source_wgsl }
  }
  if (tool === 'library_thumbnail') {
    const jpeg = tsHost.filterLibrary ? await tsHost.filterLibrary.readThumbnail(typeof args.entry_id === 'string' ? args.entry_id : '').catch(() => null) : null
    // The library folder is untrusted: a small file can declare a frame that
    // decodes to gigabytes, so only a thumbnail-sized header is shown.
    return { data_url: jpeg && thumbnailSized(jpeg) ? `data:image/jpeg;base64,${jpeg.toString('base64')}` : null }
  }
  // The panel's own `thumbnail_at`, not a tool argument: where the entry's
  // thumbnail is drawn once it is saved.
  const thumbAt = tool === 'save_to_library' ? args.thumbnail_at : undefined
  if (tool === 'save_to_library') { const { thumbnail_at: _at, ...rest } = args; args = rest }
  const user: Actor = { kind: 'User' }
  // Taken before the save awaits, so a thumbnail never draws a project opened
  // meanwhile into this entry.
  const stillCurrent = thumbAt !== undefined ? libraryHost(tsHost, user).stillCurrent() : null
  // The filter as saved: a thumbnail drawn after an edit to it would not show
  // the entry.
  const savedFilter = thumbAt !== undefined && typeof args.filter_id === 'string' && Object.hasOwn(tsHost.actor.snapshot().filters, args.filter_id) ? tsHost.actor.snapshot().filters[args.filter_id]! : null
  const out = LIBRARY_TOOLS.has(tool)
    ? await runLibraryTool(tool, args, libraryHost(tsHost, user))
    : (() => { const r = tsHost.actor.mcpCallAsUser(tool, JSON.stringify(args)); return r.ok ? r.result : toolErrorResult(r.error) })()
  const res = out as { isError?: boolean; structuredContent?: unknown; content?: Array<{ type: string; text?: string }> }
  if (res.isError) throw new Error(res.content?.find((c) => c.type === 'text')?.text ?? `${tool} was refused`)
  const record = res.structuredContent as { entry_id?: unknown; thumbnail?: boolean } | undefined
  if (thumbAt !== undefined && record && typeof record.entry_id === 'string') {
    const filterId = typeof args.filter_id === 'string' ? args.filter_id : null
    if (await writeLibraryThumbnail(tsHost, record.entry_id, thumbAt, filterId, savedFilter, stillCurrent!)) record.thumbnail = true
  }
  return res.structuredContent ?? null
}

const LIBRARY_THUMB_WIDTH = 320

/** A JPEG whose header declares a frame no larger than a thumbnail needs. */
function thumbnailSized(jpeg: Uint8Array): boolean {
  const d = stillDimensions(jpeg)
  return d !== null && d.width > 0 && d.height > 0 && d.width <= 1920 && d.height <= 1920
}

/** A library entry's `thumb.jpg` (ADR 0177): the frame at `at.t_us` as export
 *  draws it. With a filter and a visual `at.layer_id`, the filter is drawn on
 *  that layer the way `preview_filter` draws a draft, so the thumbnail shows
 *  what it does even where the clip does not use it yet. A thumbnail is extra:
 *  any failure leaves the entry without one and answers false. */
async function writeLibraryThumbnail(tsHost: TsActorHost, entryId: string, at: unknown, filterId: string | null, saved: { source_wgsl: string; params: unknown } | null, stillCurrent: () => void): Promise<boolean> {
  const jobs = tsHost.exportJobs
  const library = tsHost.filterLibrary
  if (!jobs || !library || typeof at !== 'object' || at === null) return false
  const { t_us: t, layer_id: layerId } = at as { t_us?: unknown; layer_id?: unknown }
  if (typeof t !== 'number' || !Number.isFinite(t) || t < 0) return false
  try {
    stillCurrent()
    const snap = tsHost.actor.snapshot()
    let draft: import('../../renderer/render/exportFilters').DraftFilter | undefined
    const f = filterId !== null && Object.hasOwn(snap.filters, filterId) ? snap.filters[filterId]! : null
    // The filter changed or went while the entry was written: no thumbnail.
    if (filterId !== null && (!f || !saved || f.source_wgsl !== saved.source_wgsl || JSON.stringify(f.params) !== JSON.stringify(saved.params))) return false
    const hit = f && typeof layerId === 'string' ? locateLayer(snap, layerId) : null
    if (f && hit && hit.layer.params.kind !== 'Audio') {
      const compiled = await sharedFilterCompiler().compile(f.source_wgsl, filterParamDecls(f.params))
      if (!compiled.ok) return false
      const own = hit.layer.effects.filter((e) => e.kind === `custom.${filterId}`)
      draft = {
        filter_id: filterId!, name: f.name, params: f.params,
        compiled: { key: filterVersionKey(f.source_wgsl, f.params), wgsl: compiled.wgsl, glsl: compiled.glsl },
        layer_id: hit.layer.id, effect_id: (own.find((e) => e.enabled) ?? own[0])?.id ?? DRAFT_EFFECT_ID,
      }
    }
    stillCurrent()
    const r = await jobs.renderStills({ times_us: [t], width: LIBRARY_THUMB_WIDTH, sheet: false, ...(draft ? { draft_filter: draft } : {}) })
    const jpeg = r.frames[0]?.jpeg
    if (!jpeg || !thumbnailSized(jpeg)) return false
    stillCurrent()
    await library.writeThumbnail(entryId, jpeg)
    return true
  } catch {
    return false
  }
}

/** The refusal for a filter source that does not compile, with each error's
 *  line and column; null when it compiles. */
async function filterCompileRefusal(source: string, params: Record<string, { kind: FilterParamDecl['kind'] }>): Promise<ServerResult | null> {
  const r = await sharedFilterCompiler().compile(source, filterParamDecls(params))
  return r.ok ? null : compileRefusal(r)
}

/** The tool error for a compile that failed. */
function compileRefusal(r: Extract<FilterCompileResult, { ok: false }>): ServerResult {
  const where = (e: { line: number; column: number }) => (e.line > 0 ? `line ${e.line}:${e.column}: ` : '')
  const message = `source_wgsl does not compile: ${r.errors.slice(0, 5).map((e) => where(e) + e.message).join('; ')}${r.retry ? ' (the compiler was busy: try again)' : ''}`
  return toolErrorResult({ code: 'invalid_params', message, data: { error: r.retry ? 'FilterCompilerBusy' : 'FilterCompileError', errors: r.errors } })
}

/** The draft's own effect id when it is appended to a layer: fixed, so its
 *  noise seed is the same on every try. */
const DRAFT_EFFECT_ID = 'preview-filter-draft'
const DRAFT_FILTER_ID = 'preview-filter-draft'

/** `preview_filter`: a draft filter drawn on a layer through the export-path
 *  stills, nothing written (ADR 0174). */
async function previewFilter(backend: Backend, getTsHost: () => TsActorHost | null, tsHost: TsActorHost, jobs: NonNullable<TsActorHost['exportJobs']>, args: Record<string, unknown>): Promise<ServerResult> {
  let source: string, params: Record<string, FilterParamDef>
  try {
    source = parseFilterSource(args.source_wgsl)
    params = parseFilterParams(args.params)
  } catch (e) {
    if (e instanceof McpArgError) throw new ExportJobError('invalid_params', e.message)
    throw e
  }
  const snap = tsHost.actor.snapshot()
  if (typeof args.layer_id !== 'string') throw new ExportJobError('invalid_params', 'layer_id must be a layer id')
  const hit = locateLayer(snap, args.layer_id)
  if (!hit) throw new ExportJobError('invalid_params', `layer_id ${args.layer_id} is not a layer of this project; read project://tracks for ids`)
  if (hit.layer.params.kind === 'Audio') throw new ExportJobError('invalid_params', `layer ${args.layer_id} is an Audio layer; a filter draws on a visual layer`)
  const filterId = args.filter_id === undefined ? null : args.filter_id
  if (filterId !== null && (typeof filterId !== 'string' || !Object.hasOwn(snap.filters, filterId))) throw new ExportJobError('invalid_params', `filter_id ${String(filterId)} is not a filter of this project; effects://catalog lists them`)
  const specs = filterStoredSpecs(params)
  const values: Record<string, number> = {}
  if (args.values !== undefined) {
    if (args.values === null || typeof args.values !== 'object' || Array.isArray(args.values)) throw new ExportJobError('invalid_params', 'values must be { "<stored key>": <number> }')
    for (const [k, v] of Object.entries(args.values as Record<string, unknown>)) {
      const s = Object.hasOwn(specs, k) ? specs[k]! : null
      if (!s) throw new ExportJobError('invalid_params', `values.${k} is not a param of the draft — its stored keys are ${Object.keys(specs).join(', ') || 'none'}`)
      if (typeof v !== 'number' || !Number.isFinite(v) || v < s.range[0] || v > s.range[1]) throw new ExportJobError('invalid_params', `values.${k} must be a number in [${s.range[0]}, ${s.range[1]}]`)
      values[k] = v
    }
  }
  const compare = args.compare === undefined ? false : args.compare
  if (typeof compare !== 'boolean') throw new ExportJobError('invalid_params', 'compare must be a boolean')
  const width = args.width === undefined ? 640 : args.width
  if (!Number.isInteger(width) || (width as number) < 160 || (width as number) > 1920) throw new ExportJobError('invalid_params', 'width must be an integer from 160 to 1920')
  const sheet = args.sheet === undefined ? true : args.sheet
  if (typeof sheet !== 'boolean') throw new ExportJobError('invalid_params', 'sheet must be a boolean')
  // Sampled over the layer's span when no times are given: a root layer only.
  if (args.t_us === undefined && hit.comp.id !== snap.root_id) throw new ExportJobError('invalid_params', `layer ${hit.layer.id} is inside a Group: pass t_us (root timeline times)`)
  const decls = filterParamDecls(params)
  const compiled = await sharedFilterCompiler().compile(source, decls)
  if (!compiled.ok) return compileRefusal(compiled)
  // With filter_id the draft stands in for that filter, drawn as the layer's
  // own effect of it when there is one; else it is appended to the chain.
  const kind = filterId !== null ? `custom.${filterId}` : null
  // The layer's own effect of that filter, an enabled one first: the draft
  // draws as it (switched on for the try), with `values` over its own.
  const owned = kind !== null ? hit.layer.effects.filter((e) => e.kind === kind) : []
  const own = owned.find((e) => e.enabled) ?? owned[0]
  const effectId = own?.id ?? DRAFT_EFFECT_ID
  const samples = await timelineSamples(backend, getTsHost, tsHost, args.t_us, args.t_us === undefined ? [hit.layer.id] : undefined, 12)
  const r = await jobs.renderStills({
    times_us: samples.map((s) => s.t_us), width: width as number, sheet,
    ...(compare ? { compare_effect_ids: [effectId] } : {}),
    draft_filter: {
      filter_id: filterId ?? DRAFT_FILTER_ID, name: filterId !== null ? snap.filters[filterId]!.name : 'draft', params,
      compiled: { key: filterVersionKey(source, params), wgsl: compiled.wgsl, glsl: compiled.glsl },
      layer_id: hit.layer.id, effect_id: effectId, values,
    },
  })
  const near = (t: number) => samples.reduce((best, s) => (Math.abs(s.t_us - t) < Math.abs(best.t_us - t) ? s : best), samples[0]!)
  const frames = r.frames.map((f) => { const s = near(f.t_us); return { t_us: f.t_us, ...(f.variant ? { variant: f.variant } : {}), ...(s.why ? { why: s.why } : {}) } })
  const b64 = (u: Uint8Array) => Buffer.from(u.buffer, u.byteOffset, u.byteLength).toString('base64')
  const images = r.sheet ? [{ type: 'image', data: b64(r.sheet.jpeg), mimeType: 'image/jpeg' }] : r.frames.map((f) => ({ type: 'image', data: b64(f.jpeg!), mimeType: 'image/jpeg' }))
  const record = {
    compiled: true, layer_id: hit.layer.id, ...(filterId !== null ? { filter_id: filterId } : {}),
    values, ...(own ? { effect_id: own.id } : {}), frames,
    ...(r.sheet ? { sheet: { width: r.sheet.width, height: r.sheet.height, columns: Math.min(compare ? 2 : 4, frames.length) } } : {}),
  }
  return { content: [...images, { type: 'text', text: JSON.stringify(record) }] } as unknown as ServerResult
}

/** `render_frames`: export-path stills of the root, at given times or sampled
 *  over beats' spans (`frameSamples.ts`), as images plus what each shows. */
async function renderFrames(backend: Backend, getTsHost: () => TsActorHost | null, tsHost: TsActorHost, jobs: NonNullable<TsActorHost['exportJobs']>, args: Record<string, unknown>): Promise<ServerResult> {
  const compare = args.compare === undefined ? undefined : compareEffectIds(tsHost, args.compare)
  // A compare with no times samples its own layer's span, which only a root
  // layer has on the timeline.
  const times = args.t_us, ids = args.layer_ids === undefined && times === undefined && compare ? [compare.layer_id] : args.layer_ids
  if (compare && ids && args.layer_ids === undefined) {
    const snap = tsHost.actor.snapshot()
    if (!snap.compositions[snap.root_id]!.tracks.some((t) => t.layers.some((l) => l.id === compare.layer_id))) throw new ExportJobError('invalid_params', `compare.layer_id ${compare.layer_id} is inside a Group: pass t_us (root timeline times) to compare it`)
  }
  if ((times === undefined) === (ids === undefined)) throw new ExportJobError('invalid_params', 'Pass exactly one of t_us or layer_ids')
  const width = args.width === undefined ? 640 : args.width
  if (!Number.isInteger(width) || (width as number) < 160 || (width as number) > 1920) throw new ExportJobError('invalid_params', 'width must be an integer from 160 to 1920')
  const sheet = args.sheet === undefined ? true : args.sheet
  if (typeof sheet !== 'boolean') throw new ExportJobError('invalid_params', 'sheet must be a boolean')
  const without = parseWithout(args.without, 'render_frames')
  if (without && compare) throw new ExportJobError('invalid_params', 'compare already draws a side without effects; drop without')
  const rect = parseRect(args.rect)
  // A compare draws two frames a time; the sheet still holds 24.
  const samples = await timelineSamples(backend, getTsHost, tsHost, times, ids, compare ? 12 : 24)
  const r = await jobs.renderStills({
    times_us: samples.map((s) => s.t_us), width: width as number, sheet,
    ...(without ? { without } : {}), ...(compare ? { compare_effect_ids: compare.effect_ids } : {}), ...(rect ? { rect } : {}),
  })
  const near = (t: number) => samples.reduce((best, s) => (Math.abs(s.t_us - t) < Math.abs(best.t_us - t) ? s : best), samples[0]!)
  const frames = r.frames.map((f) => { const s = near(f.t_us); return { t_us: f.t_us, ...(f.variant ? { variant: f.variant } : {}), ...(s.layer_id ? { layer_id: s.layer_id, why: s.why } : {}) } })
  const b64 = (u: Uint8Array) => Buffer.from(u.buffer, u.byteOffset, u.byteLength).toString('base64')
  const images = r.sheet ? [{ type: 'image', data: b64(r.sheet.jpeg), mimeType: 'image/jpeg' }] : r.frames.map((f) => ({ type: 'image', data: b64(f.jpeg!), mimeType: 'image/jpeg' }))
  // With `without`, `omitted` always answers: what was skipped on some frame
  // (each one labelled on the sheet), or [] when none held it.
  const omitted = without ? [...new Set(r.frames.flatMap((f) => f.omitted ?? []))] : undefined
  const record = {
    frames, ...(omitted ? { omitted } : {}),
    ...(compare ? { compare: { layer_id: compare.layer_id, effect_ids: compare.effect_ids } } : {}),
    ...(rect ? { rect } : {}),
    ...(r.sheet ? { sheet: { width: r.sheet.width, height: r.sheet.height, columns: Math.min(compare ? 2 : 4, frames.length) } } : {}),
  }
  return { content: [...images, { type: 'text', text: JSON.stringify(record) }] } as unknown as ServerResult
}

/** An encoded image (a rendered JPEG, or a pooled still's own file) as 8-bit
 *  RGBA, through Electron's image decoder (Skia's native order is BGRA on
 *  every platform the app ships on). Anything over `ANALYZE_MAX_PIXELS` is
 *  scaled down first: a tall reference must not cost main a gigabyte of
 *  buffers or a long stall. */
export type JpegDecoder = (bytes: Uint8Array | { path: string }) => Promise<RgbaImage>
const ANALYZE_MAX_PIXELS = 1920 * 1920
/** The largest still read whole for analysis, and the most pixels it may
 *  declare: past either, the bounded ffmpeg frame read stands in, so a huge
 *  or bomb-shaped file in a received project cannot exhaust main. */
const STILL_MAX_BYTES = 64 * 1024 * 1024
const STILL_MAX_PIXELS = 40_000_000
/** A pooled still's bytes: a regular file opened without following a link or
 *  blocking on a pipe, no larger than `STILL_MAX_BYTES`, read on the open
 *  handle so a swap after the pool check is not followed. */
async function readStillFile(path: string): Promise<Buffer> {
  const { constants, promises } = await import('node:fs')
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (process.platform === 'win32' ? 0 : constants.O_NONBLOCK)
  const handle = await promises.open(path, flags)
  try {
    const st = await handle.stat()
    if (!st.isFile() || st.size > STILL_MAX_BYTES) throw new ExportJobError('render_failed', 'the still is not a regular file within the size analysed whole')
    // One byte past the size tells a file that grew since the stat; a short
    // read is read on, never taken as the whole file.
    const buf = Buffer.alloc(st.size + 1)
    let got = 0
    for (;;) {
      const { bytesRead } = await handle.read(buf, got, buf.length - got, got)
      if (bytesRead === 0) break
      got += bytesRead
      if (got === buf.length) throw new ExportJobError('render_failed', 'the still changed while it was read')
    }
    const bytes = buf.subarray(0, got)
    // The size its own header declares, not the pool's metadata (the
    // sender's word): an unknown format or a bomb takes the ffmpeg read.
    const dim = stillDimensions(bytes)
    if (!dim || !(dim.width > 0 && dim.height > 0) || dim.width * dim.height > STILL_MAX_PIXELS) throw new ExportJobError('render_failed', 'the still is not a size or format decoded whole for analysis')
    return bytes
  } finally { await handle.close() }
}
const decodeJpeg: JpegDecoder = async (input) => {
  const { nativeImage } = await import('electron')
  // Bytes, never `createFromPath`: that one reads `name@2x.png` as a HiDPI
  // representation (DIP size, a bitmap twice as wide) and loads a `@2x`
  // sibling no pool check covered.
  const bytes = 'path' in input ? await readStillFile(input.path) : Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  let img = nativeImage.createFromBuffer(bytes)
  if (img.isEmpty()) throw new ExportJobError('render_failed', 'a frame could not be decoded for analysis')
  let { width, height } = img.getSize()
  if (!(width > 0 && height > 0)) throw new ExportJobError('render_failed', 'a frame could not be decoded for analysis')
  if (width * height > ANALYZE_MAX_PIXELS) {
    const k = Math.sqrt(ANALYZE_MAX_PIXELS / (width * height))
    img = img.resize({ width: Math.max(1, Math.floor(width * k)), height: Math.max(1, Math.floor(height * k)), quality: 'good' })
    ;({ width, height } = img.getSize())
  }
  const bgra = img.toBitmap()
  if (bgra.length !== width * height * 4) throw new ExportJobError('render_failed', 'a frame decoded to an unexpected size for analysis')
  const data = new Uint8Array(width * height * 4)
  // Skia's bitmap is premultiplied: a translucent pixel is read as its own
  // colour, not darkened toward black.
  for (let i = 0; i < data.length; i += 4) {
    const a = bgra[i + 3]!, k = a > 0 && a < 255 ? 255 / a : 1
    data[i] = Math.min(255, Math.round(bgra[i + 2]! * k)); data[i + 1] = Math.min(255, Math.round(bgra[i + 1]! * k)); data[i + 2] = Math.min(255, Math.round(bgra[i]! * k)); data[i + 3] = a
  }
  // The decoder leaves a JPEG as stored; a phone's portrait still is turned
  // upright here, as ffmpeg and the renderer show it.
  return orientRgba({ width, height, data }, jpegOrientation(bytes))
}

/** One source frame of a pooled Video or Image item, decoded, from the
 *  item's own bytes (refused when its file is missing or changed, ADR 0153):
 *  what `analyze_look` and `match_look` read a reference from. */
export async function sourceFrameImage(backend: Backend, getTsHost: () => TsActorHost | null, tsHost: TsActorHost, media: string, src: number, decode: JpegDecoder, tool: string): Promise<RgbaImage> {
  const pool = tsHost.actor.snapshot().media_pool
  const item = Object.hasOwn(pool, media) ? pool[media] : undefined
  if (!item) throw new ExportJobError('invalid_params', `media_id ${media} is not in the pool; read project://media for ids`)
  if (item.kind !== 'Video' && item.kind !== 'Image') throw new ExportJobError('invalid_params', `media ${media} is ${item.kind}: ${tool} reads a Video or Image item`)
  if (item.kind === 'Image' && src !== 0) throw new ExportJobError('invalid_params', `media ${media} is a still: src_us must be 0`)
  const held = await tsHost.poolFiles.settle(item)
  if (held === 'missing') throw new ExportJobError('source_missing', `${tool}: the source file ${item.path_abs} is missing — import the original file again to restore it`, { error: 'SourceMissing', media_id: item.id })
  if (held === 'changed') throw new ExportJobError('source_changed', `${tool}: ${item.path_abs} was changed outside LMCut and no longer holds this media — import the original file again, or import the new file as new media`, { error: 'SourceChanged', media_id: item.id })
  // A still is decoded from its own file at full detail; the ffmpeg frame
  // read (640 px, recompressed) is its fallback, as for its thumbnail.
  if (item.kind === 'Image') { const still = await decode({ path: item.path_abs }).catch(() => undefined); if (still) return still }
  let blob: string | undefined
  try {
    const res = await handleReadResource(backend, getTsHost, `media://${media}/frame/${src}`)
    blob = (res as { contents?: Array<{ blob?: string }> }).contents?.[0]?.blob
  } catch (e) {
    // A frame read that failed for its own reason (the memory budget, a
    // file error) keeps that reason; describeFault names its family.
    throw new ExportJobError('render_failed', (e as Error).message)
  }
  if (typeof blob !== 'string') throw new ExportJobError('invalid_params', `media ${media} has no frame at ${src} µs`)
  return decode(new Uint8Array(Buffer.from(blob, 'base64')))
}

/** `analyze_look`: the numbers of a look (tone, zones, white balance,
 *  saturation, contrast, palette, noise, sharpness) on timeline frames drawn
 *  by the `render_frames` pipeline, or on one source frame (a reference
 *  still included), over `rect` when given. Read-only. */
export async function analyzeLookTool(backend: Backend, getTsHost: () => TsActorHost | null, tsHost: TsActorHost, jobs: NonNullable<TsActorHost['exportJobs']> | undefined, args: Record<string, unknown>, decode: JpegDecoder = decodeJpeg): Promise<Record<string, unknown>> {
  const rect = parseRect(args.rect)
  const media = args.media_id
  if (media !== undefined) {
    if (args.t_us !== undefined || args.layer_ids !== undefined || args.without !== undefined) throw new ExportJobError('invalid_params', 'media_id reads a source frame: pass src_us with it, not t_us, layer_ids or without')
    if (typeof media !== 'string' || !media) throw new ExportJobError('invalid_params', 'media_id must be a media id from project://media')
    const src = args.src_us === undefined ? 0 : args.src_us
    if (!Number.isInteger(src) || (src as number) < 0) throw new ExportJobError('invalid_params', 'src_us must be a non-negative integer')
    const image = await sourceFrameImage(backend, getTsHost, tsHost, media, src as number, decode, 'analyze_look')
    const stats = analyzeLook(image, rect)
    return { frames: [{ media_id: media, src_us: src, ...stats }], ...(rect ? { rect } : {}) }
  }
  if (args.src_us !== undefined) throw new ExportJobError('invalid_params', 'src_us needs media_id')
  if (!jobs) throw new ExportJobError('export_unavailable', 'Frame rendering is unavailable')
  const times = args.t_us, ids = args.layer_ids
  if ((times === undefined) === (ids === undefined)) throw new ExportJobError('invalid_params', 'Pass exactly one of t_us, layer_ids or media_id')
  const without = parseWithout(args.without, 'analyze_look')
  const samples = await timelineSamples(backend, getTsHost, tsHost, times, ids, 24)
  // A region is analysed at a resolution where it keeps ~640 px across.
  const width = rect ? Math.min(1920, Math.ceil(640 / rect.w)) : 640
  const r = await jobs.renderStills({ times_us: samples.map((s) => s.t_us), width, sheet: false, ...(without ? { without } : {}) })
  const near = (t: number) => samples.reduce((best, s) => (Math.abs(s.t_us - t) < Math.abs(best.t_us - t) ? s : best), samples[0]!)
  const frames: Array<Record<string, unknown> & LookStats> = []
  for (const f of r.frames) {
    const s = near(f.t_us)
    frames.push({ t_us: f.t_us, ...(s.layer_id ? { layer_id: s.layer_id, why: s.why } : {}), ...(f.omitted ? { omitted: f.omitted } : {}), ...analyzeLook(await decode(f.jpeg!), rect) })
  }
  return { frames, ...(frames.length > 1 ? { summary: summarizeLooks(frames) } : {}), ...(rect ? { rect } : {}) }
}

export async function readMediaFrameDataUrl(
  backend: Backend,
  getTsHost: () => TsActorHost | null,
  mediaId: string,
  tUs: number,
): Promise<string> {
  const uri = `media://${mediaId}/frame/${Math.trunc(tUs)}`
  const res = await handleReadResource(backend, getTsHost, uri)
  const content = (res as { contents?: Array<{ blob?: string; mimeType?: string }> }).contents?.[0]
  if (typeof content?.blob !== 'string') throw new Error(`${uri} returned no image`)
  return `data:${content.mimeType ?? 'image/jpeg'};base64,${content.blob}`
}

/** The two refusals `media://{id}/description` answers with when the DEFAULT
 *  view simply holds nothing: no description has been computed at that key yet,
 *  or no engine is configured to have computed one. Both mean "not described" to
 *  a reader, which is why `readMediaDescription` folds them into `null` instead
 *  of throwing — a Panel column has one empty state, and a backend that is not
 *  set up is the describe dialog's news to break, not a shot row's.
 *
 *  Matched on the leading phrase and unanchored: the media id and the backend
 *  tag are interpolated into both sentences, and the resource errors are prose
 *  with no structured code to key on. Every OTHER failure — an unknown media id,
 *  an unreadable cache file — still throws, because those are real. */
const NOT_DESCRIBED = /no description computed yet for media|no video-understanding backend/

/** The cached description for one source under the view the app's settings name
 *  — the resolver's backend at the configured sampling, focus and UI language —
 *  or `null` when nothing is cached there, read through the SAME
 *  `media://{id}/description` or `media://{id}/shot-description` resource an agent reads.
 *
 *  Exported for the renderer's description channel (`index.ts`), the way
 *  `readMediaFrameDataUrl` is. This resource serves ONE view, and the injection
 *  is what makes it the right one: the same provider fills the tool's omitted
 *  view arguments, so what a gesture writes is what a Panel reopened in a later
 *  session finds.
 *
 *  `getVlm` is not optional here as it is on the frame read: the resource needs
 *  the merged backend config to resolve which backend's cache key to look
 *  under, and an empty config would report every source as undescribed. */
export async function readMediaDescription(
  backend: Backend,
  getTsHost: () => TsActorHost | null,
  mediaId: string,
  getVlm: VlmProvider,
  purpose: import('../../shared/description').DescriptionPurpose = 'clip',
): Promise<unknown | null> {
  const uri = `media://${mediaId}/${purpose === 'shot' ? 'shot-description' : 'description'}`
  let res: ServerResult
  try {
    res = await handleReadResource(backend, getTsHost, uri, getVlm)
  } catch (err) {
    if (NOT_DESCRIBED.test(String(err))) return null
    throw err
  }
  const content = (res as { contents?: Array<{ text?: string }> }).contents?.[0]
  if (typeof content?.text !== 'string') throw new Error(`${uri} returned no body`)
  return JSON.parse(content.text)
}

/** `withLog`'s `observe` seam for one session: which tools' commits may be
 *  attributed to their call, and the actor to watch for them.
 *
 *  Only the `'ts'` route qualifies, and by ROUTE rather than by tool name: it is
 *  the only route that commits inside `handleCallTool`'s synchronous prefix. The
 *  `async` hybrids are excluded because two overlapping ones would each see the
 *  other's commit, and a row attributed to the wrong tool is worse than a
 *  mechanical one. Exported for the gate, which drives the same predicate the
 *  session does rather than a copy of it. */
export function mcpCommitObserver(getTsHost: () => TsActorHost | null): (tool: string) => McpCommitWindow | null {
  return (tool: string) => {
    if (routeMcpTool(tool) !== 'ts') return null
    // No host and even a 'ts' tool is forwarded to the backend, where there is
    // no actor to watch.
    const tsHost = getTsHost()
    return tsHost ? openCommitWindow(tsHost.actor) : null
  }
}

/** The phase hook for the Activity row of the call running in this async
 *  context: captured now, because the phases arrive from a native event, far
 *  outside it. Heartbeats change nothing a row shows. */
function activityPhase(getTsHost: () => TsActorHost | null): ComputeCaller['onPhase'] {
  const agent = getTsHost()?.agent
  const activity = agent?.currentCall?.()?.activity_id
  if (!agent || !activity) return undefined
  return (job, cause) => {
    if (cause !== 'heartbeat') agent.setCompute(activity, { job_id: job.job_id, phase: job.phase, phase_since: job.phase_since })
  }
}

/** The injectable seams of one MCP session. An options bag rather than trailing
 *  positionals: `log` is the fourth and every one of them is optional, and each
 *  omitted seam must keep the behaviour it had before it existed. */
export interface McpServerOptions {
  connectionId?: string
  /** What `initialize` reports as the server version. `startMcpHost` injects
   *  `app.getVersion()`, which is package.json's — this file stays
   *  Electron-free so Vitest can load it, so the real value can only arrive as
   *  a seam. Absent (tests, a direct `buildMcpServer`) reports `0.0.0-dev`. */
  version?: string
  getTsHost?: () => TsActorHost | null
  getSpeech?: SpeechProvider
  getVlm?: VlmProvider
  /** Resolves a subject Audio layer to the baked peaks file `detect_pauses`
   *  must read. Omitted → the raw media peaks, the pre-bake behaviour. */
  peaksPathFor?: PeaksPathProvider
  /** LogBus emit + workspace identity for the six request handlers. Omitted →
   *  no rows at all, which is what a `buildMcpServer` without a bus wants.
   *
   *  `observe` is not the caller's to set — the session builds it below from its
   *  own routing table and actor — so it is typed out rather than left as a knob
   *  that would be accepted and silently overwritten. */
  log?: Omit<McpLogDeps, 'observe'>
  /** Renders `preview_motif`'s frames. Omitted → every preview is refused as
   *  `closed`. */
  captureMotifPng?: MotifPngCapture
}

/** The URIs each session subscribed to (`resources/subscribe`), exactly as
 *  the client wrote them. */
const subscriptions = new WeakMap<Server, Set<string>>()

/** The longest URI a session may subscribe to, and how many it may hold: the
 *  set lives as long as the session and every notice walks it. */
export const SUBSCRIBE_URI_MAX = 2048
export const SUBSCRIPTIONS_MAX = 64

/** Why `uri` cannot be subscribed to, or null. A briefs query is checked for
 *  shape as the read checks it; whether its composition exists is not, since
 *  that changes while the subscription stands. */
function subscribeProblem(uri: string, subscribed: ReadonlySet<string>): string | null {
  if (uri.length > SUBSCRIBE_URI_MAX) return `resource URI is ${uri.length} characters; the most a subscription takes is ${SUBSCRIBE_URI_MAX}`
  // Refused rather than answered and dropped as other silent resources are:
  // it sits under project://briefs, whose subscription does notify, so an
  // accepted one would read as a promise of notices it never sends.
  if (briefChangesId(uri) !== null) return `${uri} sends no notices — re-read it when you need it (after your edits, before acting on it)`
  if (!isBriefsUri(uri)) return null
  const parsed = parseBriefsQuery(uri)
  if ('problem' in parsed) return parsed.problem
  if (!subscribed.has(uri) && subscribed.size >= SUBSCRIPTIONS_MAX) {
    return `this session already holds ${SUBSCRIPTIONS_MAX} subscriptions — resources/unsubscribe one before subscribing to another`
  }
  return null
}

/** notifications/resources/updated to `server` for each of its subscriptions
 *  `uri` covers: the URI itself and any query variant of it, since a change to
 *  the resource may change what every filtered read answers. Each notice names
 *  the URI the client subscribed to. A session already closed is skipped. */
export function notifyResourceUpdated(server: Server, uri: string): void {
  const subscribed = subscriptions.get(server)
  if (subscribed === undefined) return
  for (const sub of subscribed) {
    if (sub !== uri && !sub.startsWith(`${uri}?`)) continue
    try {
      server.sendResourceUpdated({ uri: sub }).catch(() => { /* session may have closed */ })
    } catch { /* no transport: the session closed */ }
  }
}

export function buildMcpServer(backend: Backend, opts: McpServerOptions = {}): Server {
  const getTsHost = opts.getTsHost ?? (() => null)
  const getSpeech = opts.getSpeech ?? NO_SPEECH
  const getVlm = opts.getVlm ?? NO_VLM
  const peaksPathFor = opts.peaksPathFor ?? NO_PEAKS_PATH
  const captureMotifPng = opts.captureMotifPng ?? NO_MOTIF_CAPTURE
  // `observe` is the session's to supply, not the caller's: it is the one log
  // seam that needs the routing table and the actor. An un-instrumented build
  // gets no window at all — nothing would read it, and the subscribe/unsubscribe
  // per call would be pure churn.
  const log: McpLogDeps = opts.log ? { ...opts.log, observe: mcpCommitObserver(getTsHost) } : NO_MCP_LOG
  // `instructions` rides on `initialize`: the ten-line etiquette every client
  // reads before its first call (`instructions.ts`), closed by the version a
  // skill copy must match. `version` is the app's (`app.getVersion()` in
  // `mcp/index.ts`); a bare `electron.exe out/main` dev launch reports
  // Electron's, since there is no package.json in that path.
  const version = opts.version ?? '0.0.0-dev'
  const server = new Server(
    { name: 'lmcut', version },
    { capabilities: { tools: {}, resources: { listChanged: true, subscribe: true }, prompts: {} }, instructions: mcpInstructions(version) },
  )
  const subscribed = new Set<string>()
  subscriptions.set(server, subscribed)
  // One Server per session (`mcp/index.ts`), so this closure resolves to the
  // client that opened *this* session — `undefined` until it has initialized.
  const clientInfo = (): { name: string; version?: string } | undefined => server.getClientVersion()

  const connectionId = opts.connectionId ?? randomUUID()
  // Read or write is the catalog's own `readOnlyHint` — the one statement of
  // the split, so the agent panel's read rows and the annotations a
  // client sees cannot disagree. A non-tool method (a list, a resource read)
  // is a read by nature; a tool name the catalog does not know is logged as an
  // operation and refused as unknown by the dispatcher. Resolved on the first
  // tracked call, not at build: a host without an agent service never asks.
  const track: typeof withLog = (method, handler, deps, client) => withLog(method, async (req, extra) => {
    const service = getTsHost()?.agent
    if (!service) return handler(req, extra)
    const params = (req.params ?? {}) as Record<string, unknown>
    const tool = method === 'tools/call' ? String(params.name ?? '') : method
    const read = method !== 'tools/call' || (await readOnlyTools(backend)).has(tool)
    return service.run(connectionId, clientInfo()?.name ?? 'MCP', tool,
      method === 'tools/call' ? params.arguments ?? {} : params, read, () => handler(req, extra))
  }, deps, client)

  // Every handler goes through withLog: the funnel is what keeps a newly added
  // tool logged with nothing to remember. See `docs/status-log.md`.
  server.setRequestHandler(ListToolsRequestSchema, track('tools/list', async () => {
    const rust = (await rustCatalog(backend)).tools
    return { tools: mergeMcpCatalog(rust, [...MCP_TOOL_DEFS, ...MOTIF_TOOL_DEFS, ...EXPORT_TOOL_DEFS]) } as unknown as ServerResult
  }, log, clientInfo))
  // A clip-compute call also gets its registry caller (ADR 0121), built here
  // because only this closure holds the session: its transport is what tells a
  // cancel from a disconnect, and its activity row is the one the phases go to.
  // Synchronous, so the LANDMINE in `handleCallTool` holds.
  const callTool = track('tools/call', async (req: CallToolRequest, extra: unknown) => {
    const name = req.params.name
    const client = clientInfo()?.name
    const compute = COMPUTE_TOOLS.has(name)
      ? mcpComputeCaller({ extra, client: client ?? 'MCP', closed: () => server.transport === undefined, onPhase: activityPhase(getTsHost) })
      : undefined
    return handleCallTool(backend, getTsHost, name, (req.params.arguments ?? {}) as Record<string, unknown>, getSpeech, getVlm, peaksPathFor, client, compute, captureMotifPng)
  }, log, clientInfo)
  server.setRequestHandler(CallToolRequestSchema, (req: CallToolRequest, extra: unknown) =>
    callTool(req, extra))
  server.setRequestHandler(ListResourcesRequestSchema, track('resources/list', async () => {
    const cat = await rustCatalog(backend)
    const tsHost = getTsHost()
    const media = tsHost && !noProjectOpen(tsHost) ? mediaResourceDefs(tsHost.actor.snapshot().media_pool) : []
    return { resources: [...mergeMcpResources(cat.resources, [...MOTIF_RESOURCE_DEFS, ...HOST_RESOURCE_DEFS]), ...skillResourceDefs(), ...media] } as unknown as ServerResult
  }, log, clientInfo))
  server.setRequestHandler(ListResourceTemplatesRequestSchema, track('resources/templates/list', async () => {
    return { resourceTemplates: HOST_RESOURCE_TEMPLATES } as unknown as ServerResult
  }, log, clientInfo))
  server.setRequestHandler(ReadResourceRequestSchema, track('resources/read', async (req: ReadResourceRequest) =>
    handleReadResource(backend, getTsHost, req.params.uri, getVlm),
  log, clientInfo))
  server.setRequestHandler(SubscribeRequestSchema, track('resources/subscribe', async (req: SubscribeRequest) => {
    const uri = req.params.uri
    const problem = subscribeProblem(uri, subscribed)
    if (problem !== null) throw new McpError(ErrorCode.InvalidParams, problem)
    // Any other resource sends no notice, so its subscription is answered and
    // not kept: keeping it would only grow the set.
    if (isBriefsUri(uri)) subscribed.add(uri)
    return {} as ServerResult
  }, log, clientInfo))
  server.setRequestHandler(UnsubscribeRequestSchema, track('resources/unsubscribe', async (req: UnsubscribeRequest) => {
    subscribed.delete(req.params.uri)
    return {} as ServerResult
  }, log, clientInfo))
  server.setRequestHandler(ListPromptsRequestSchema, track('prompts/list', async () => {
    return { prompts: JSON.parse(await backend.mcpListPrompts()) } as unknown as ServerResult
  }, log, clientInfo))
  server.setRequestHandler(GetPromptRequestSchema, track('prompts/get', async (req: GetPromptRequest) => {
    return unwrap(
      await backend.mcpGetPrompt(req.params.name, JSON.stringify(req.params.arguments ?? {})),
    ) as ServerResult
  }, log, clientInfo))

  return server
}
