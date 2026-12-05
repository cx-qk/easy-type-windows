import type { AppConfig } from '../stores/appStore'

export const microphoneStorageKey = 'dsh.voice-input.microphone'

const microphoneListStorageKey = 'dsh.voice-input.microphone-list'
type MicrophoneOption = Pick<MediaDeviceInfo, 'deviceId' | 'label'>

export async function listMicrophones(): Promise<MicrophoneOption[]> {
  const devices = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? []
  const inputs = devices.filter((device) => device.kind === 'audioinput' && device.deviceId)
  if (inputs.length) {
    const options = inputs
      .filter((device) => device.deviceId !== 'default')
      .map(({ deviceId, label }) => ({ deviceId, label }))
    try {
      localStorage.setItem(microphoneListStorageKey, JSON.stringify(options))
    } catch {
      // The current choices are still usable if the webview cannot save them.
    }
    return options
  }

  // WebView2 can hide device IDs until the first recording after launch.
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(microphoneListStorageKey) ?? 'null')
    return Array.isArray(saved)
      ? saved.filter(
          (device) => typeof device?.deviceId === 'string' && typeof device.label === 'string',
        )
      : []
  } catch {
    return []
  }
}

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
