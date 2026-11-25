import type { AppConfig } from '../stores/appStore'

export const microphoneStorageKey = 'dsh.voice-input.microphone'

export function previouslySelectedMicrophone(): AppConfig['microphone_device'] {
  try {
    const value = JSON.parse(localStorage.getItem(microphoneStorageKey) || '{}')
    if (typeof value.id === 'string')
      return { id: value.id, label: typeof value.label === 'string' ? value.label : '' }
  } catch {
    /* A missing or invalid preference uses the system input, when necessary. */
  }
  return null
}
