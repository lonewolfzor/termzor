import type { TermzorApi } from '../shared/types'

declare global {
  interface Window {
    termzor: TermzorApi
  }
}

export {}
