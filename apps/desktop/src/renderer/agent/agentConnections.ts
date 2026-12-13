// The MCP clients connected right now, polled from main's `agent_connections`.
// Main pushes no event for a client registering, so every surface that shows
// whether an agent is connected polls on the same period.
import { useEffect, useRef, useState } from 'react'
import { invoke } from '@/bridge/ipc'
import type { AgentConnectionSnapshot } from '../../shared/agent-activity'

export const AGENT_CONNECTIONS_POLL_MS = 2000

/** The latest snapshot, `null` before the first answer and after a failed
 *  one, so a reader never claims "no agent" before it has asked. `onPoll`
 *  runs at the start of every poll, the first included. Passing `enabled = false`
 *  suspends polling without running IPC; incrementing `refreshKey` forces an
 *  immediate refresh while enabled. */
export function useAgentConnections(
  onPoll?: () => void,
  enabled = true,
  refreshKey = 0,
): AgentConnectionSnapshot | null {
  const [connections, setConnections] = useState<AgentConnectionSnapshot | null>(null)
  const tick = useRef(onPoll)
  tick.current = onPoll
  useEffect(() => {
    if (!enabled) return
    let disposed = false, pending = false
    const refresh = async () => {
      tick.current?.()
      if (pending) return
      pending = true
      try { const value = await invoke<AgentConnectionSnapshot>('agent_connections'); if (!disposed) setConnections(value) }
      catch { if (!disposed) setConnections(null) }
      finally { pending = false }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), AGENT_CONNECTIONS_POLL_MS)
    return () => { disposed = true; clearInterval(timer) }
  }, [enabled, refreshKey])
  return connections
}

/** Whether to offer connecting an agent: main answered with an available MCP
 *  host, no client is registered and no work session is open. Unknown or
 *  offline is not "no agent connected". */
export function noAgentConnected(connections: AgentConnectionSnapshot | null, sessionOpen: boolean): boolean {
  return connections !== null && connections.available && connections.connections.length === 0 && !sessionOpen
}
