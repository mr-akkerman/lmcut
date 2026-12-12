// Main-process guarantees for switching and creating projects from an open
// editor (ADR 0170): atomic `replaceWorkspace` swap, `sameFolder` no-op that
// preserves history/checkpoints/tacks/agent session, active-export and quit
// refusals, autosave flush of project + briefs before swap, failure recovery
// leaving the active project untouched, and serialization of concurrent calls.

import { describe, expect, it, vi } from 'vitest'
import { createTsActorHost } from './ts-actor-host'
import { ExportJobError, ExportJobs } from '../exportJobs'
import { createRecentsStore } from '../recents'
import { createViewStateStore } from '../view-state'
import { createAppSettingsStore } from '../app-settings'
import { createExportSettingsStore } from '../export-settings'
import { createKeybindingsStore } from '../keybindings'

interface FixtureOptions {
  realPath?: (p: string) => string
  exportBusy?: () => boolean
  useRealExportJobs?: boolean
}

function makeHostFixture(opts: FixtureOptions = {}) {
  const vfs: Record<string, string> = {}
  const dirsMade = new Set<string>()
  const memFs = {
    exists: (p: string) => Object.prototype.hasOwnProperty.call(vfs, p) || dirsMade.has(p),
    readFile: (p: string) => {
      if (!Object.prototype.hasOwnProperty.call(vfs, p)) throw new Error(`vfs: file not found: ${p}`)
      return vfs[p]!
    },
    writeFile: (p: string, t: string) => { vfs[p] = t },
    rename: (a: string, b: string) => { vfs[b] = vfs[a]!; delete vfs[a] },
    mkdirp: (d: string) => { dirsMade.add(d) },
    copyFile: (s: string, d: string) => { vfs[d] = vfs[s]! },
    readdir: (d: string) =>
      Object.keys(vfs)
        .filter((k) => k.startsWith(d + '/') && k.slice(d.length + 1).indexOf('/') === -1)
        .map((k) => k.slice(d.length + 1)),
    rm: (p: string) => { delete vfs[p] },
  }

  let wsDir: string | null = null
  const commitCalls: string[] = []
  const onWorkspaceChanging = vi.fn()
  const onWorkspaceOpened = vi.fn()
  const sent: { event: string; payload: unknown }[] = []

  const memNapi = {
    commitWorkspace: async (p: string) => {
      wsDir = p
      commitCalls.push(p)
    },
    endWorkspace: async () => { wsDir = null },
    pushRecent: (_p: string, _n: string) => {},
    setLastNewProjectParent: (_p: string) => {},
    enqueueJobsForMedia: async (_j: string) => {},
  }

  const join = (...parts: string[]) => parts.join('/').replace(/\/+/g, '/')
  const sessions: Array<ReturnType<ExportJobs['rendererSession']>> = []
  let hostRef: ReturnType<typeof createTsActorHost> | null = null

  const realExportJobs: ExportJobs | undefined = opts.useRealExportJobs
    ? new ExportJobs({
        host: () => hostRef,
        native: async () => null,
        send: (event) => {
          if (event !== 'export:session_ready') return
          const session = realExportJobs!.rendererSession()
          realExportJobs!.rendererReady('renderer', session.root_id, session.generation)
          sessions.push(session)
        },
      })
    : undefined

  const fakeExportJobs = opts.exportBusy
    ? ({
        assertWritable: () => {
          if (opts.exportBusy!()) {
            throw new ExportJobError(
              'export_busy',
              'An export is active; finish or discard it before editing or switching projects',
            )
          }
        },
        workspaceSettled: () => {},
      } as unknown as ExportJobs)
    : undefined

  const exportJobs = realExportJobs ?? fakeExportJobs

  const deps = {
    send: (event: string, payload: unknown) => { sent.push({ event, payload }) },
    poolFs: {
      stat: (p: string) => (memFs.exists(p) ? { size: 0, mtimeSecs: 0 } : null),
      statAsync: async (p: string) => (memFs.exists(p) ? { size: 0, mtimeSecs: 0 } : null),
    },
    fs: memFs,
    join,
    napi: memNapi,
    compute: {
      probeMedia: async () => '{}',
      hashMediaSource: async () => 'h',
      parseSubtitles: async () => '{}',
      synthesizeSpeechCompute: async () => '{}',
    },
    enqueueWorkspaceCopy: async () => {},
    readFile: (p: string) => memFs.readFile(p),
    statPath: () => ({ kind: 'file' as const, readable: true }),
    ...(opts.realPath ? { realPath: opts.realPath } : {}),
    workspaceDir: () => wsDir,
    appSettings: createAppSettingsStore({ fs: memFs, path: '/cfg/app_settings.json', dir: '/cfg' }),
    viewState: createViewStateStore({ fs: memFs, join }),
    exportSettings: createExportSettingsStore({ fs: memFs, join }),
    keybindings: createKeybindingsStore({ fs: memFs, path: '/cfg/keybindings.json', dir: '/cfg' }),
    recents: createRecentsStore({ fs: memFs, path: '/cfg/recents.json', dir: '/cfg' }),
    ...(exportJobs ? { exportJobs } : {}),
    onWorkspaceChanging: () => {
      realExportJobs?.forgetRenderer()
      onWorkspaceChanging()
    },
    onWorkspaceOpened,
  }

  const host = createTsActorHost(deps)
  hostRef = host
  return { host, deps, vfs, dirsMade, commitCalls, onWorkspaceChanging, onWorkspaceOpened, sent, sessions }
}

const projectArgs = (name: string) => ({
  parentFolder: '/projects',
  name,
  width: 1920,
  height: 1080,
  fpsNum: 30,
  fpsDen: 1,
})

describe('project switching from the editor (ts-actor-host)', () => {
  it('treats switching to the already-open folder (including trailing slash, .., and symlink) as a pure no-op', async () => {
    const { host, commitCalls, onWorkspaceChanging } = makeHostFixture({
      realPath: (p) => (p === '/aliases/alpha-link' ? '/projects/Alpha' : p),
    })
    host.start()
    try {
      const dir = (await host.handleInvoke('project_new_workspace', projectArgs('Alpha'))) as string
      await host.handleInvoke('add_marker', { tUs: 1_000_000 })
      const checkpointId = (await host.handleInvoke('project_create_checkpoint', { label: 'Keep me' })) as string
      await host.agent.run('conn-1', 'test-agent', 'begin_agent_session', {}, false, () =>
        host.agent.begin('keep session'),
      )
      const [tackId] = await host.agent.run('conn-1', 'test-agent', 'create_tacks', {}, false, () =>
        host.agent.tacks.create([
          {
            kind: 'note',
            label: 'Check pacing',
            body: 'Keep this tack alive',
            t_us: 0,
            end_t_us: null,
            composition_id: host.actor.snapshot().root_id,
          },
        ]),
      )

      const beforePub = host.publication()
      const beforeHistory = host.actor.historyStatus()
      commitCalls.length = 0
      onWorkspaceChanging.mockClear()

      for (const spelling of [dir, `${dir}/`, '/projects/other/../Alpha', '/aliases/alpha-link']) {
        const res = await host.published(() =>
          host.handleInvoke('project_open', { path: spelling, skipIfOpen: true }),
        )
        expect(res).toEqual({ value: { switched: false }, publication: null })
      }

      expect(commitCalls).toEqual([])
      expect(onWorkspaceChanging).not.toHaveBeenCalled()
      expect(host.publication()).toEqual(beforePub)
      expect(host.actor.historyStatus()).toEqual(beforeHistory)
      expect(host.actor.listCheckpoints().some((c) => c.id === checkpointId)).toBe(true)
      expect(host.agent.tacks.has(tackId!)).toBe(true)
      expect(host.agent.snapshot().session?.reason).toBe('keep session')
    } finally {
      host.stop()
    }
  })

  it('flushes unsaved edits and briefs to disk before swapping atomically to another project', async () => {
    const { host, vfs } = makeHostFixture()
    host.start()
    try {
      const dirA = (await host.handleInvoke('project_new_workspace', projectArgs('Alpha'))) as string
      const dirB = (await host.handleInvoke('project_new_workspace', projectArgs('Beta'))) as string

      // Re-enter Alpha, make an unsaved marker edit and a brief, then switch to Beta.
      await host.handleInvoke('project_open', { path: dirA })
      const markerId = (await host.handleInvoke('add_marker', { tUs: 2_000_000 })) as string
      const rootId = host.actor.snapshot().root_id
      const brief = (await host.handleInvoke('brief_create', {
        text: 'Tighten opening',
        place: { kind: 'frame', composition_id: rootId, t_us: 0 },
      })) as { id: string }

      const beforeSession = host.publication().version.session
      const switched = await host.published(() =>
        host.handleInvoke('project_open', { path: dirB, skipIfOpen: true }),
      )

      expect(switched.value).toEqual({ switched: true })
      expect(switched.publication?.session).toBe(beforeSession + 1)
      expect(host.openedProject()).toEqual({ dir: dirB })
      expect(host.actor.snapshot().metadata.name).toBe('Beta')

      // Alpha's project.json on disk carries both the marker and the brief.
      const savedAlpha = JSON.parse(vfs[`${dirA}/project.json`]!)
      expect(savedAlpha.compositions[savedAlpha.root_id].markers).toEqual([
        expect.objectContaining({ id: markerId }),
      ])
      expect(savedAlpha.briefs).toEqual([
        expect.objectContaining({ id: brief.id, text: 'Tighten opening' }),
      ])
    } finally {
      host.stop()
    }
  })

  it('refuses switching to another project or creating one while an export is active, while keeping sameFolder a no-op', async () => {
    let exportActive = false
    const { host } = makeHostFixture({ exportBusy: () => exportActive })
    host.start()
    try {
      const dirA = (await host.handleInvoke('project_new_workspace', projectArgs('Alpha'))) as string
      const dirB = (await host.handleInvoke('project_new_workspace', projectArgs('Beta'))) as string
      await host.handleInvoke('project_open', { path: dirA })
      const marker = await host.handleInvoke('add_marker', { tUs: 1_000_000 })
      const beforePub = host.publication()

      exportActive = true
      await expect(
        host.handleInvoke('project_open', { path: dirB, skipIfOpen: true }),
      ).rejects.toThrow('An export is active; finish or discard it before editing or switching projects')
      await expect(
        host.handleInvoke('project_new_workspace', projectArgs('Gamma')),
      ).rejects.toThrow('An export is active; finish or discard it before editing or switching projects')

      // Same-folder switch stays a no-op even while exporting.
      await expect(
        host.handleInvoke('project_open', { path: dirA, skipIfOpen: true }),
      ).resolves.toEqual({ switched: false })

      expect(host.openedProject()).toEqual({ dir: dirA })
      expect(host.publication()).toEqual(beforePub)
      expect(host.actor.snapshot().compositions[host.actor.snapshot().root_id]!.markers).toEqual([
        expect.objectContaining({ id: marker }),
      ])
    } finally {
      host.stop()
    }
  })

  it('keeps the active project open and restores export readiness when the target fails to open', async () => {
    const { host, deps, vfs, dirsMade, sessions } = makeHostFixture({
      useRealExportJobs: true,
      realPath: (p) => {
        if (p === '/projects/Deleted') {
          const err = new Error('ENOENT') as NodeJS.ErrnoException
          err.code = 'ENOENT'
          throw err
        }
        return p
      },
    })
    host.start()
    try {
      const dirA = (await host.handleInvoke('project_new_workspace', projectArgs('Alpha'))) as string
      await host.handleInvoke('add_marker', { tUs: 1_000_000 })
      const beforePub = host.publication()
      const beforeHistory = host.actor.historyStatus()

      // Missing folder (even when realPath throws ENOENT).
      await expect(
        host.handleInvoke('project_open', { path: '/projects/Deleted', skipIfOpen: true }),
      ).rejects.toThrow('ProjectFolderMissing')
      expect(host.openedProject()).toEqual({ dir: dirA })
      expect(host.publication()).toEqual(beforePub)
      expect(host.actor.historyStatus()).toEqual(beforeHistory)

      // Existing folder without project.json.
      dirsMade.add('/projects/EmptyFolder')
      await expect(
        host.handleInvoke('project_open', { path: '/projects/EmptyFolder', skipIfOpen: true }),
      ).rejects.toThrow('NotProjectFolder')

      // Corrupt JSON / schema too new.
      dirsMade.add('/projects/TooNew')
      vfs['/projects/TooNew/project.json'] = JSON.stringify({ schema_version: 999 })
      await expect(
        host.handleInvoke('project_open', { path: '/projects/TooNew', skipIfOpen: true }),
      ).rejects.toThrow('ProjectSchemaTooNew')

      // Flush disk error keeps current project open.
      const dirB = '/projects/ValidOther'
      dirsMade.add(dirB)
      vfs[`${dirB}/project.json`] = vfs[`${dirA}/project.json`]!
      const origWrite = deps.fs.writeFile
      deps.fs.writeFile = () => { throw new Error('disk full') }
      await expect(
        host.handleInvoke('project_open', { path: dirB, skipIfOpen: true }),
      ).rejects.toThrow('disk full')
      deps.fs.writeFile = origWrite

      expect(host.openedProject()).toEqual({ dir: dirA })
      expect(host.publication()).toEqual(beforePub)
      expect(host.actor.historyStatus()).toEqual(beforeHistory)
      // Export session readiness was restored after each failed transition.
      expect(sessions.length).toBeGreaterThan(1)
      expect(sessions.at(-1)?.root_id).toBe(host.actor.snapshot().root_id)
    } finally {
      host.stop()
    }
  })

  it('refuses project switch and creation once shutdown has begun', async () => {
    const { host } = makeHostFixture()
    host.start()
    try {
      const dirA = (await host.handleInvoke('project_new_workspace', projectArgs('Alpha'))) as string
      await host.shutdown()
      expect(host.openedProject()).toBeNull()

      await expect(
        host.handleInvoke('project_open', { path: dirA, skipIfOpen: true }),
      ).rejects.toThrow('LMCut is quitting')
      await expect(
        host.handleInvoke('project_new_workspace', projectArgs('AfterQuit')),
      ).rejects.toThrow('LMCut is quitting')
      expect(host.openedProject()).toBeNull()
    } finally {
      host.stop()
    }
  })

  it('serializes a queued switch behind an in-flight open so a repeat to the same target resolves as a no-op', async () => {
    const { host, deps } = makeHostFixture()
    host.start()
    try {
      const dirA = (await host.handleInvoke('project_new_workspace', projectArgs('Alpha'))) as string
      const dirB = (await host.handleInvoke('project_new_workspace', projectArgs('Beta'))) as string
      await host.handleInvoke('project_open', { path: dirA })

      let releaseCommit!: () => void
      const origCommit = deps.napi.commitWorkspace
      let holdNext = true
      deps.napi.commitWorkspace = async (p: string) => {
        await origCommit(p)
        if (holdNext) {
          holdNext = false
          await new Promise<void>((resolve) => { releaseCommit = resolve })
        }
      }

      const beforeSession = host.publication().version.session
      const first = host.handleInvoke('project_open', { path: dirB, skipIfOpen: true })
      await vi.waitFor(() => expect(releaseCommit).toBeTypeOf('function'))
      const duplicate = host.handleInvoke('project_open', { path: dirB, skipIfOpen: true })
      releaseCommit()

      expect(await first).toEqual({ switched: true })
      expect(await duplicate).toEqual({ switched: false })
      expect(host.publication().version.session).toBe(beforeSession + 1)
      expect(host.openedProject()).toEqual({ dir: dirB })
    } finally {
      host.stop()
    }
  })

  it('flushes unsaved edits before creating a new workspace and keeps current project intact when target folder exists', async () => {
    const { host, vfs } = makeHostFixture()
    host.start()
    try {
      const dirA = (await host.handleInvoke('project_new_workspace', projectArgs('Alpha'))) as string
      const markerId = (await host.handleInvoke('add_marker', { tUs: 1_500_000 })) as string
      const beforePub = host.publication()

      // Duplicate folder fails without touching Alpha.
      await expect(
        host.handleInvoke('project_new_workspace', projectArgs('Alpha')),
      ).rejects.toThrow('ProjectFolderExists')
      expect(host.openedProject()).toEqual({ dir: dirA })
      expect(host.publication()).toEqual(beforePub)

      // Fresh workspace flushes Alpha's edit first, then switches atomically.
      const dirNew = (await host.handleInvoke('project_new_workspace', projectArgs('FreshCut'))) as string
      expect(host.openedProject()).toEqual({ dir: dirNew })
      expect(host.actor.snapshot().metadata.name).toBe('FreshCut')
      const savedAlpha = JSON.parse(vfs[`${dirA}/project.json`]!)
      expect(savedAlpha.compositions[savedAlpha.root_id].markers).toEqual([
        expect.objectContaining({ id: markerId }),
      ])
    } finally {
      host.stop()
    }
  })
})
