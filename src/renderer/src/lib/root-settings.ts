const STORAGE_KEY = 'termzor.rootEscalateCommand.v1'
/** Matches common CLI habit (`sudo su`). Older installs may still have `sudo -i` in localStorage. */
export const DEFAULT_ROOT_ESCALATE_COMMAND = 'sudo su'

export function loadRootEscalateCommand(): string {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw == null) return DEFAULT_ROOT_ESCALATE_COMMAND
    const trimmed = raw.trim()
    return trimmed || DEFAULT_ROOT_ESCALATE_COMMAND
  } catch {
    return DEFAULT_ROOT_ESCALATE_COMMAND
  }
}

export function saveRootEscalateCommand(command: string): void {
  const trimmed = command.trim() || DEFAULT_ROOT_ESCALATE_COMMAND
  try {
    localStorage.setItem(STORAGE_KEY, trimmed)
  } catch {
    // ignore quota / private mode
  }
}

/** Clear stored override so the current default applies. */
export function resetRootEscalateCommand(): string {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
  return DEFAULT_ROOT_ESCALATE_COMMAND
}
