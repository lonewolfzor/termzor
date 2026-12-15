import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { resolve as resolvePath } from 'node:path'

export interface ResolvedSshConfig {
  hostAlias: string
  hostname: string
  user: string
  port: number
  identityFiles: string[]
  /** OpenSSH IdentityAgent (path, SSH_AUTH_SOCK, or none). */
  identityAgent?: string
  /** OpenSSH IdentitiesOnly yes/no. */
  identitiesOnly: boolean
  proxyCommand?: string
  proxyJump?: string
  raw: Record<string, string>
}

/** Strip optional `ssh ` prefix and whitespace from the connect target box. */
export function parseConnectTarget(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) {
    throw new Error('Enter a host alias (e.g. sample or ssh sample)')
  }
  const withoutSsh = trimmed.replace(/^ssh\s+/i, '').trim()
  // Drop trailing user args if someone pastes a fuller command; take first token.
  const alias = withoutSsh.split(/\s+/)[0]
  if (!alias || alias.startsWith('-')) {
    throw new Error('Could not parse host alias from target')
  }
  return alias
}

function expandHome(path: string): string {
  if (path.startsWith('~/') || path === '~') {
    return resolvePath(homedir(), path.slice(2))
  }
  return path
}

/**
 * Ask system OpenSSH for the effective config for a Host alias.
 * Honors Include, Match, ProxyJump→ProxyCommand expansion, etc.
 */
export function resolveSshConfig(hostAlias: string): Promise<ResolvedSshConfig> {
  return new Promise((resolve, reject) => {
    const child = spawn('ssh', ['-G', hostAlias], {
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe']
    })

    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('error', (err) => {
      reject(
        new Error(
          `Failed to run ssh -G (is OpenSSH installed?): ${err.message}`
        )
      )
    })
    child.on('close', (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `ssh -G ${hostAlias} failed (exit ${code}): ${stderr.trim() || stdout.trim()}`
          )
        )
        return
      }

      const raw: Record<string, string> = {}
      const identityFiles: string[] = []

      for (const line of stdout.split(/\r?\n/)) {
        if (!line.trim()) continue
        const sp = line.indexOf(' ')
        if (sp === -1) continue
        const key = line.slice(0, sp).toLowerCase()
        const value = line.slice(sp + 1)
        if (key === 'identityfile') {
          identityFiles.push(expandHome(value))
        } else {
          // First wins for most keys; ssh -G already emits effective values.
          if (!(key in raw)) raw[key] = value
        }
      }

      const hostname = raw.hostname || hostAlias
      const user = raw.user || process.env.USER || 'root'
      const port = Number.parseInt(raw.port || '22', 10)
      const proxyCommand = raw.proxycommand?.trim() || undefined
      const proxyJump = raw.proxyjump?.trim() || undefined
      const identityAgent = raw.identityagent?.trim() || undefined
      const identitiesOnly = /^(yes|true|1)$/i.test(
        (raw.identitiesonly || '').trim()
      )

      resolve({
        hostAlias,
        hostname,
        user,
        port: Number.isFinite(port) ? port : 22,
        identityFiles,
        identityAgent,
        identitiesOnly,
        proxyCommand,
        proxyJump,
        raw
      })
    })
  })
}

/** Expand %h/%p/%r tokens used in OpenSSH ProxyCommand. */
export function expandProxyCommand(
  command: string,
  cfg: ResolvedSshConfig
): string {
  return command
    .replace(/%h/g, cfg.hostname)
    .replace(/%p/g, String(cfg.port))
    .replace(/%r/g, cfg.user)
}
