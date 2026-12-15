import { existsSync, statSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { resolve as resolvePath } from 'node:path'

function expandHome(path: string): string {
  if (path.startsWith('~/') || path === '~') {
    return resolvePath(homedir(), path.slice(2))
  }
  return path
}

function isSocketPath(path: string): boolean {
  try {
    const st = statSync(path)
    // On macOS/Linux agent socks are sockets; some stubs are fifos.
    return st.isSocket() || st.isFIFO()
  } catch {
    return false
  }
}

function runCapture(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (c: string) => {
      stdout += c
    })
    child.stderr.on('data', (c: string) => {
      stderr += c
    })
    child.on('error', () => {
      resolve({ code: null, stdout: '', stderr: 'spawn error' })
    })
    child.on('close', (code) => {
      resolve({ code, stdout, stderr })
    })
  })
}

async function launchctlGetenv(name: string): Promise<string | undefined> {
  if (process.platform !== 'darwin') return undefined
  const { code, stdout } = await runCapture('launchctl', ['getenv', name])
  if (code !== 0) return undefined
  const value = stdout.trim()
  return value || undefined
}

async function loginShellAuthSock(): Promise<string | undefined> {
  const shell = process.env.SHELL || '/bin/zsh'
  // Prefer a login interactive shell so macOS/user profile exports match Terminal.app.
  const { code, stdout } = await runCapture(shell, [
    '-l',
    '-c',
    'printf %s "$SSH_AUTH_SOCK"'
  ])
  if (code !== 0) return undefined
  const value = stdout.trim()
  return value || undefined
}

export interface AgentResolveResult {
  /** Absolute path suitable for SSH_AUTH_SOCK / ssh2 `agent`, or undefined if none. */
  socketPath?: string
  /** Where the path came from (for diagnostics). */
  source: string
  /** True when IdentityAgent none — intentionally no agent. */
  disabled: boolean
}

/**
 * Resolve the OpenSSH agent socket the same way a Terminal session would.
 *
 * Electron (Dock / Finder / IDE launch) often lacks SSH_AUTH_SOCK that CLI
 * shells inherit from launchd / profile. Without it, ProxyJump's `ssh -W`
 * and ssh2 agent auth both hang until readyTimeout.
 */
export async function resolveSshAuthSock(
  identityAgent?: string
): Promise<AgentResolveResult> {
  const trimmed = identityAgent?.trim()
  if (trimmed && trimmed.toLowerCase() === 'none') {
    return { source: 'identityagent=none', disabled: true }
  }

  const candidates: Array<{ path: string; source: string }> = []

  if (trimmed && trimmed !== 'SSH_AUTH_SOCK') {
    candidates.push({
      path: expandHome(trimmed),
      source: 'identityagent'
    })
  }

  if (process.env.SSH_AUTH_SOCK?.trim()) {
    candidates.push({
      path: process.env.SSH_AUTH_SOCK.trim(),
      source: 'env'
    })
  }

  const launchd = await launchctlGetenv('SSH_AUTH_SOCK')
  if (launchd) {
    candidates.push({ path: launchd, source: 'launchctl' })
  }

  const fromShell = await loginShellAuthSock()
  if (fromShell) {
    candidates.push({ path: fromShell, source: 'login-shell' })
  }

  // Deduplicate while preserving order.
  const seen = new Set<string>()
  for (const c of candidates) {
    if (seen.has(c.path)) continue
    seen.add(c.path)
    if (existsSync(c.path) && isSocketPath(c.path)) {
      return { socketPath: c.path, source: c.source, disabled: false }
    }
  }

  // Fall back to first candidate even if missing — caller logs the miss.
  if (candidates.length > 0) {
    return {
      socketPath: candidates[0].path,
      source: `${candidates[0].source}(missing)`,
      disabled: false
    }
  }

  return { source: 'none', disabled: false }
}

/**
 * Ensure `process.env.SSH_AUTH_SOCK` is set for the main process and children
 * (ProxyCommand / `ssh -W`). Safe to call once at app ready and again per connect.
 */
export async function ensureSshAuthSock(
  identityAgent?: string
): Promise<AgentResolveResult> {
  const resolved = await resolveSshAuthSock(identityAgent)
  if (resolved.disabled) {
    delete process.env.SSH_AUTH_SOCK
    return resolved
  }
  if (resolved.socketPath) {
    process.env.SSH_AUTH_SOCK = resolved.socketPath
  }
  return resolved
}

/** Env for spawned OpenSSH helpers — always includes a best-effort agent sock. */
export function sshChildEnv(
  socketPath?: string
): NodeJS.ProcessEnv {
  const env = { ...process.env }
  if (socketPath) {
    env.SSH_AUTH_SOCK = socketPath
  }
  // Avoid interactive askpass popups hanging ProxyCommand with no UI.
  if (!env.SSH_ASKPASS_REQUIRE) {
    env.SSH_ASKPASS_REQUIRE = 'never'
  }
  return env
}
