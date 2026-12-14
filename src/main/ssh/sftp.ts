import type { SFTPWrapper } from 'ssh2'
import type { RemoteDirEntry } from '../../shared/types'

export function listDir(
  sftp: SFTPWrapper,
  remotePath: string
): Promise<RemoteDirEntry[]> {
  return new Promise((resolve, reject) => {
    sftp.readdir(remotePath, (err, list) => {
      if (err) {
        reject(err)
        return
      }
      const entries = list
        .filter((e) => e.filename !== '.' && e.filename !== '..')
        .map((e) => {
          const attrs = e.attrs
          const mode = attrs.mode ?? 0
          const isDirectory = (mode & 0o170000) === 0o040000
          const isSymlink = (mode & 0o170000) === 0o120000
          const isFile = (mode & 0o170000) === 0o100000
          const path =
            remotePath === '/'
              ? `/${e.filename}`
              : `${remotePath.replace(/\/$/, '')}/${e.filename}`
          let type: RemoteDirEntry['type'] = '-'
          if (isDirectory) type = 'd'
          else if (isSymlink) type = 'l'
          else if (isFile) type = '-'
          return {
            name: e.filename,
            path,
            type,
            size: attrs.size ?? 0,
            modifyTime: (attrs.mtime ?? 0) * 1000,
            accessTime: (attrs.atime ?? 0) * 1000,
            isDirectory,
            isFile,
            isSymlink
          }
        })
        .sort((a, b) => {
          if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
          return a.name.localeCompare(b.name)
        })
      resolve(entries)
    })
  })
}

export function readFileUtf8(
  sftp: SFTPWrapper,
  remotePath: string,
  maxBytes = 256_000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    const stream = sftp.createReadStream(remotePath, {
      start: 0,
      end: Math.max(0, maxBytes - 1)
    })
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
      total += chunk.length
      if (total >= maxBytes) stream.destroy()
    })
    stream.on('error', reject)
    stream.on('close', () => {
      resolve(Buffer.concat(chunks).toString('utf8'))
    })
  })
}

export function realpath(sftp: SFTPWrapper, remotePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    sftp.realpath(remotePath, (err, abs) => {
      if (err) reject(err)
      else resolve(abs)
    })
  })
}
