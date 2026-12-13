import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../stores/appStore'
import { useSpeechCapture } from '../useSpeechCapture'

const mocks = vi.hoisted(() => {
  type Deferred = { promise: Promise<void>; resolve: () => void }
  const deferred = (): Deferred => {
    let resolve!: () => void
    const promise = new Promise<void>((done) => {
      resolve = done
    })
    return { promise, resolve }
  }
  const instances: Array<{
    started: Deferred
    stopped: { promise: Promise<Uint8Array>; resolve: (bytes: Uint8Array) => void }
    begin: ReturnType<typeof vi.fn>
    start: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
    dispose: ReturnType<typeof vi.fn>
    amplitude: ReturnType<typeof vi.fn>
  }> = []
  let listener:
    | ((event: {
        payload: {
          id: string
          action: 'start' | 'stop' | 'cancel'
          maxSeconds?: number
          pcm?: boolean
        }
      }) => void)
    | undefined
  const invoke = vi.fn().mockResolvedValue(undefined)
  const unlisten = vi.fn()
  const listen = vi.fn((_name: string, callback: typeof listener) => {
    listener = callback
    return Promise.resolve(unlisten)
  })
  class Recording {
    started = deferred()
    stopped = (() => {
      let resolve!: (bytes: Uint8Array) => void
      const promise = new Promise<Uint8Array>((done) => {
        resolve = done
      })
      return { promise, resolve }
    })()
    begin = vi.fn()
    start = vi.fn(() => this.started.promise)
    stop = vi.fn(() => this.stopped.promise)
    dispose = vi.fn().mockResolvedValue(undefined)
    amplitude = vi.fn(() => 0.25)
    constructor() {
      instances.push(this)
    }
  }
  return {
    instances,
    invoke,
    listen,
    unlisten,
    Recording,
    emit: (payload: Parameters<NonNullable<typeof listener>>[0]['payload']) =>
      listener?.({ payload }),
  }
})

vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('../../lib/speechAudio', () => ({
  Recording: mocks.Recording,
  audioBase64: (bytes: Uint8Array) => Array.from(bytes).join(','),
}))
vi.mock('../../lib/pcmRecording', () => ({
  PcmRecording: class extends mocks.Recording {},
  preparePcmContext: vi.fn(),
}))

function Harness() {
  useSpeechCapture()
  return null
}
async function flush() {
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve()
  })
}
async function emit(payload: Parameters<typeof mocks.emit>[0]) {
  act(() => mocks.emit(payload))
  await flush()
}

describe('Browser microphone host lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    mocks.instances.length = 0
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    useAppStore.setState({ savedConfig: null })
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('arms only after opt-in, reuses a pending microphone, and releases on disable', async () => {
    vi.stubGlobal('navigator', { platform: 'Win32' })
    render(<Harness />)
    await flush()
    expect(mocks.instances).toHaveLength(0)
    const { config, setSavedConfig } = useAppStore.getState()
    setSavedConfig({ ...config, microphone_pre_roll: true })
    const [mic] = mocks.instances
    expect(mic.start).toHaveBeenCalledWith(expect.any(Function), true)
    await emit({ id: 'early', action: 'start', pcm: true })
    expect(mocks.instances).toHaveLength(1)
    expect(mic.begin).not.toHaveBeenCalled()
    mic.started.resolve()
    await flush()
    expect(mic.begin).toHaveBeenCalledOnce()
    await emit({ id: 'early', action: 'cancel' })
    expect(mic.dispose).toHaveBeenCalledOnce()
    expect(mocks.instances).toHaveLength(2)
    setSavedConfig({ ...config, microphone_pre_roll: false })
    expect(mocks.instances[1].dispose).toHaveBeenCalledOnce()
    expect(mocks.instances[1].begin).not.toHaveBeenCalled()
  })

  it('does not announce capture readiness until the recorder has acquired the device', async () => {
    render(<Harness />)
    await flush()
    await emit({ id: 'capture-1', action: 'start' })
    expect(mocks.invoke).toHaveBeenCalledWith('speech_capture_host_ready')
    expect(mocks.invoke).not.toHaveBeenCalledWith('speech_capture_ready', expect.anything())
    mocks.instances[0].started.resolve()
    await flush()
    expect(mocks.invoke).toHaveBeenCalledWith('speech_capture_ready', { id: 'capture-1' })
  })

  it('leaves PCM capture readiness to the native audio receiver after the graph opens', async () => {
    render(<Harness />)
    await flush()
    await emit({ id: 'pcm-capture', action: 'start', pcm: true })
    mocks.instances[0].started.resolve()
    await flush()
    act(() => vi.advanceTimersByTime(50))
    expect(mocks.invoke).toHaveBeenCalledWith('speech_capture_volume', {
      id: 'pcm-capture',
      volume: 0.25,
    })
    expect(mocks.invoke).not.toHaveBeenCalledWith('speech_capture_ready', expect.anything())
    await emit({ id: 'pcm-capture', action: 'cancel' })
    expect(mocks.instances[0].dispose).toHaveBeenCalled()
  })

  it('waits for the final encoded recording and passes every byte to the native carrier', async () => {
    render(<Harness />)
    await flush()
    await emit({ id: 'capture-2', action: 'start' })
    const recording = mocks.instances[0]
    recording.started.resolve()
    await flush()
    await emit({ id: 'capture-2', action: 'stop', maxSeconds: 131 })
    await emit({ id: 'capture-2', action: 'stop', maxSeconds: 131 })
    expect(recording.stop).toHaveBeenCalledWith()
    expect(recording.stop).toHaveBeenCalledTimes(1)
    expect(mocks.invoke).not.toHaveBeenCalledWith('speech_capture_complete', expect.anything())
    recording.stopped.resolve(new Uint8Array([0, 127, 128, 255]))
    await flush()
    expect(mocks.invoke).toHaveBeenCalledWith('speech_capture_complete', {
      id: 'capture-2',
      wavBase64: '0,127,128,255',
    })
    const calls = mocks.invoke.mock.calls.length
    act(() => vi.advanceTimersByTime(200))
    await flush()
    expect(mocks.invoke.mock.calls.length).toBe(calls)
  })

  it('cleans up its level meter when stop arrives before microphone acquisition finishes', async () => {
    render(<Harness />)
    await flush()
    await emit({ id: 'early-stop', action: 'start' })
    await emit({ id: 'early-stop', action: 'stop' })
    const recording = mocks.instances[0]
    recording.started.resolve()
    await flush()
    recording.stopped.resolve(new Uint8Array([0, 0]))
    await flush()
    const completedCalls = mocks.invoke.mock.calls.length
    act(() => vi.advanceTimersByTime(200))
    await flush()
    expect(mocks.invoke.mock.calls.length).toBe(completedCalls)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('disposes a cancelled pending acquisition without later publishing ready or audio', async () => {
    render(<Harness />)
    await flush()
    await emit({ id: 'cancelled', action: 'start' })
    const recording = mocks.instances[0]
    await emit({ id: 'cancelled', action: 'cancel' })
    expect(recording.dispose).toHaveBeenCalled()
    recording.started.resolve()
    await flush()
    expect(mocks.invoke).not.toHaveBeenCalledWith('speech_capture_ready', { id: 'cancelled' })
    expect(mocks.invoke).not.toHaveBeenCalledWith('speech_capture_complete', expect.anything())
    expect(recording.stop).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('unmounting releases an active recorder and level meter', async () => {
    const { unmount } = render(<Harness />)
    await flush()
    await emit({ id: 'unmount', action: 'start' })
    const recording = mocks.instances[0]
    recording.started.resolve()
    await flush()
    unmount()
    await flush()
    expect(recording.dispose).toHaveBeenCalled()
    expect(mocks.unlisten).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not restart the meter when readiness acknowledgement arrives after cancellation', async () => {
    render(<Harness />)
    await flush()
    await emit({ id: 'late-ready', action: 'start' })
    let acknowledge!: () => void
    const acknowledgement = new Promise<void>((resolve) => {
      acknowledge = resolve
    })
    mocks.invoke.mockImplementationOnce(() => acknowledgement)
    mocks.instances[0].started.resolve()
    await flush()
    await emit({ id: 'late-ready', action: 'cancel' })
    acknowledge()
    await flush()
    act(() => vi.advanceTimersByTime(200))
    await flush()
    expect(mocks.invoke).not.toHaveBeenCalledWith('speech_capture_volume', expect.anything())
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancelling during WAV rendering suppresses a late completed recording', async () => {
    render(<Harness />)
    await flush()
    await emit({ id: 'rendering', action: 'start' })
    const recording = mocks.instances[0]
    recording.started.resolve()
    await flush()
    await emit({ id: 'rendering', action: 'stop' })
    await emit({ id: 'rendering', action: 'cancel' })
    recording.stopped.resolve(new Uint8Array([1, 2]))
    await flush()
    expect(mocks.invoke).not.toHaveBeenCalledWith('speech_capture_complete', expect.anything())
    expect(mocks.invoke).not.toHaveBeenCalledWith('speech_capture_failed', expect.anything())
    expect(recording.dispose).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reports carrier failure before releasing the session so the native sender can be closed', async () => {
    render(<Harness />)
    await flush()
    await emit({ id: 'carrier-error', action: 'start' })
    const recording = mocks.instances[0]
    recording.started.resolve()
    await flush()
    await emit({ id: 'carrier-error', action: 'stop' })
    mocks.invoke.mockRejectedValueOnce(new Error('native WAV carrier rejected the recording'))
    recording.stopped.resolve(new Uint8Array([1, 2]))
    await flush()
    expect(mocks.invoke).toHaveBeenCalledWith('speech_capture_failed', {
      id: 'carrier-error',
      error: 'Error: native WAV carrier rejected the recording',
    })
    expect(recording.dispose).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
