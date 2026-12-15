import { app, shell } from 'electron'
import { appLog } from './app-log'

const GITHUB_OWNER = 'lonewolfzor'
const GITHUB_REPO = 'termzor'
const LATEST_RELEASE_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`
const RELEASE_DOWNLOAD_PREFIX = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/`
const RELEASE_PAGE_PREFIX = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/`

export type UpdateCheckResult =
  | {
      status: 'current'
      currentVersion: string
      latestVersion: string
    }
  | {
      status: 'available'
      currentVersion: string
      latestVersion: string
      dmgUrl: string
      releaseUrl: string
    }
  | {
      status: 'unavailable'
      currentVersion: string
      reason: string
    }

interface GitHubReleaseAsset {
  name: string
  browser_download_url: string
}

interface GitHubLatestRelease {
  tag_name?: string
  html_url?: string
  assets?: GitHubReleaseAsset[]
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '')
}

/** Compare dotted numeric versions (e.g. 0.1.0 vs 0.2.0). */
export function compareVersions(a: string, b: string): number {
  const left = normalizeVersion(a)
    .split(/[.+-]/)
    .map((part) => Number.parseInt(part, 10))
    .map((n) => (Number.isFinite(n) ? n : 0))
  const right = normalizeVersion(b)
    .split(/[.+-]/)
    .map((part) => Number.parseInt(part, 10))
    .map((n) => (Number.isFinite(n) ? n : 0))
  const len = Math.max(left.length, right.length)
  for (let i = 0; i < len; i++) {
    const da = left[i] ?? 0
    const db = right[i] ?? 0
    if (da !== db) return da < db ? -1 : 1
  }
  return 0
}

function archHints(arch: string): string[] {
  if (arch === 'arm64') return ['arm64', 'aarch64']
  if (arch === 'x64') return ['x64', 'amd64', 'x86_64']
  return [arch]
}

export function pickMacDmgUrl(
  assets: GitHubReleaseAsset[],
  arch: string = process.arch
): string | null {
  const dmgs = assets.filter((asset) =>
    asset.name.toLowerCase().endsWith('.dmg')
  )
  if (dmgs.length === 0) return null

  const hints = archHints(arch)
  const match = dmgs.find((asset) => {
    const name = asset.name.toLowerCase()
    return hints.some((hint) => name.includes(hint))
  })
  return (match ?? dmgs[0]).browser_download_url
}

function isAllowedUpdateUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return false
    if (parsed.hostname !== 'github.com') return false
    return (
      parsed.href.startsWith(RELEASE_DOWNLOAD_PREFIX) ||
      parsed.href.startsWith(RELEASE_PAGE_PREFIX)
    )
  } catch {
    return false
  }
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  const currentVersion = app.getVersion()

  try {
    const response = await fetch(LATEST_RELEASE_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Termzor/${currentVersion}`
      },
      signal: AbortSignal.timeout(10_000)
    })

    if (!response.ok) {
      const reason =
        response.status === 404
          ? 'No GitHub releases published yet'
          : `GitHub release check failed (${response.status})`
      appLog.warn('update', reason)
      return { status: 'unavailable', currentVersion, reason }
    }

    const release = (await response.json()) as GitHubLatestRelease
    const tag = release.tag_name?.trim()
    if (!tag) {
      const reason = 'Latest release has no tag_name'
      appLog.warn('update', reason)
      return { status: 'unavailable', currentVersion, reason }
    }

    const latestVersion = normalizeVersion(tag)
    const releaseUrl =
      release.html_url ||
      `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tag/${encodeURIComponent(tag)}`

    if (compareVersions(currentVersion, latestVersion) >= 0) {
      return { status: 'current', currentVersion, latestVersion }
    }

    const dmgUrl = pickMacDmgUrl(release.assets ?? [])
    if (!dmgUrl || !isAllowedUpdateUrl(dmgUrl)) {
      const reason = 'Latest release has no macOS DMG asset'
      appLog.warn('update', `${reason} tag=${tag}`)
      return { status: 'unavailable', currentVersion, reason }
    }

    appLog.info(
      'update',
      `update available current=${currentVersion} latest=${latestVersion}`
    )
    return {
      status: 'available',
      currentVersion,
      latestVersion,
      dmgUrl,
      releaseUrl
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    appLog.warn('update', `could not check for updates: ${reason}`)
    return {
      status: 'unavailable',
      currentVersion,
      reason: "Couldn't check for updates"
    }
  }
}

export async function openUpdateUrl(url: string): Promise<{ ok: boolean }> {
  if (!isAllowedUpdateUrl(url)) {
    appLog.warn('update', `blocked non-release URL`)
    return { ok: false }
  }
  await shell.openExternal(url)
  return { ok: true }
}
