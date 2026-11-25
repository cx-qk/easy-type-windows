import { afterEach, describe, expect, it, vi } from 'vitest'
import { Recording, RecordingError } from '../../vendor/dsh-audio.js'

type PreviewableRecording = Recording & { preview(onError?: (error: Error) => void): Promise<void> }

const originalDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
afterEach(() => {
  if (originalDevices) Object.defineProperty(navigator, 'mediaDevices', originalDevices)
  else Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true })
  vi.unstubAllGlobals()
})

describe('original DSH microphone acquisition', () => {
  it('releases a permission grant that resolves after the recording was cancelled', async () => {
    let grant!: (stream: MediaStream) => void
    const getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          grant = resolve
        }),
    )
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    })
    const disposed = vi.fn()
    const recording = new Recording(disposed) as PreviewableRecording
    const acquired = recording.preview().catch((error: unknown) => error)
    await recording.dispose()
    const stop = vi.fn()
    grant({ getTracks: () => [{ stop }] } as unknown as MediaStream)
    const error = await acquired
    expect(error).toBeInstanceOf(RecordingError)
    expect((error as RecordingError).kind).toBe('cancelled')
    expect(stop).toHaveBeenCalledTimes(1)
    expect(disposed).toHaveBeenCalledTimes(1)
  })

  it('uses DSH echo cancellation, noise suppression and the selected microphone device', async () => {
    const stop = vi.fn()
    const track = { stop, addEventListener: vi.fn() }
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [track] })
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    })
    const close = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal(
      'AudioContext',
      class {
        state = 'running'
        close = close
        createAnalyser() {
          return { fftSize: 0 }
        }
        createMediaStreamSource() {
          return { connect: vi.fn() }
        }
      },
    )
    const recording = new Recording(() => {}, 'selected-device') as PreviewableRecording
    await recording.preview()
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        deviceId: { exact: 'selected-device' },
      },
      video: false,
    })
    await recording.dispose()
    expect(stop).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  })
})
