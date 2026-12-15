const STORAGE_KEY = 'termzor.rootEscalateCommand.v1'
export const DEFAULT_ROOT_ESCALATE_COMMAND = 'sudo -i'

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
