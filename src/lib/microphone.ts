import type { AppConfig } from '../stores/appStore'

export const microphoneStorageKey = 'dsh.voice-input.microphone'

const microphoneListStorageKey = 'dsh.voice-input.microphone-list'
type MicrophoneOption = Pick<MediaDeviceInfo, 'deviceId' | 'label'>
export const defaultMicrophoneId = 'default'

export async function readMicrophoneInputs(): Promise<MediaDeviceInfo[]> {
  const devices = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])) ?? []
  return devices.filter((device) => device.kind === 'audioinput' && device.deviceId)
}

export async function listMicrophones(): Promise<{
  defaultLabel: string
  devices: MicrophoneOption[]
}> {
  const inputs = await readMicrophoneInputs()
  const defaultLabel = inputs.find((device) => device.deviceId === defaultMicrophoneId)?.label ?? ''
  if (inputs.length) {
    const options = inputs
      .filter((device) => ![defaultMicrophoneId, 'communications'].includes(device.deviceId))
      .map(({ deviceId, label }) => ({ deviceId, label }))
    try {
      localStorage.setItem(microphoneListStorageKey, JSON.stringify(options))
    } catch {
      // The current choices are still usable if the webview cannot save them.
    }
    return { defaultLabel, devices: options }
  }

  // WebView2 can hide device IDs until the first recording after launch.
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(microphoneListStorageKey) ?? 'null')
    const devices = Array.isArray(saved)
      ? saved.filter(
          (device) =>
            typeof device?.deviceId === 'string' &&
            device.deviceId !== 'communications' &&
            typeof device.label === 'string',
        )
      : []
    return { defaultLabel, devices }
  } catch {
    return { defaultLabel, devices: [] }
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
