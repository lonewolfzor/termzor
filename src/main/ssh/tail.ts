import { randomUUID } from 'node:crypto'
import type { Client, ClientChannel } from 'ssh2'

export interface TailHandle {
  tailId: string
  path: string
  stop: () => void
}

function shellQuote(path: string): string {
  return `'${path.replace(/'/g, `'\\''`)}'`
}

/**
 * Live log follow via SSH exec: `tail -n 2000 -F -- path`
 * Prefer this over SFTP offset polling (product decision).
 */
export function startRemoteTail(
  client: Client,
  remotePath: string,
  handlers: {
    onData: (data: string) => void
    onEnded: (info: {
      code: number | null
      signal: string | null
      error?: string
    }) => void
  }
): TailHandle {
  const tailId = randomUUID()
  let stream: ClientChannel | null = null
  let stopped = false

  const command = `tail -n 2000 -F -- ${shellQuote(remotePath)}`

  client.exec(command, (err, channel) => {
    if (err) {
      handlers.onEnded({ code: null, signal: null, error: err.message })
      return
    }
    if (stopped) {
      channel.close()
      return
    }
    stream = channel
    channel.setEncoding('utf8')
    channel.on('data', (data: string) => {
      handlers.onData(data)
    })
    channel.stderr.setEncoding('utf8')
    channel.stderr.on('data', (data: string) => {
      // tail -F often prints "file truncated" / "become inaccessible" on stderr
      handlers.onData(`\n[tail] ${data}`)
    })
    channel.on('close', (code: number | null, signal: string | null) => {
      handlers.onEnded({ code, signal })
    })
  })

  return {
    tailId,
    path: remotePath,
    stop: () => {
      stopped = true
      if (stream) {
        stream.close()
        stream = null
      }
    }
  }
}
