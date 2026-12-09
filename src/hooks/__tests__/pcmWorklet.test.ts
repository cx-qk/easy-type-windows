import { afterEach, describe, expect, it, vi } from 'vitest'
import { PcmResampler } from '../../lib/pcm-worklet.js'
import { PcmRecording, preparePcmContext } from '../../lib/pcmRecording'

describe('Microphone PCM input', () => {
  afterEach(() => vi.unstubAllGlobals())

  function microphone(deviceId = 'default') {
    const track = Object.assign(new EventTarget(), {
      readyState: 'live',
      getSettings: () => ({ deviceId }),
      stop: vi.fn(),
    })
    const stream = {
      getTracks: () => [track],
      getAudioTracks: () => [track],
    } as unknown as MediaStream
    return { stream, track }
  }

  function captureHost() {
    const port = {
      onmessage: (_event: { data: unknown }) => {},
      postMessage: vi.fn(),
      close: vi.fn(),
    }
    const context = {
      audioWorklet: { addModule: vi.fn().mockResolvedValue(undefined) },
      createMediaStreamSource: vi.fn((_stream: MediaStream) => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
      })),
      resume: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    }
    const createContext = vi.fn()
    const createWorklet = vi.fn()
    const media = Object.assign(new EventTarget(), {
      getUserMedia: vi.fn<() => Promise<MediaStream>>(),
      enumerateDevices: vi.fn().mockResolvedValue([]),
    })
    vi.stubGlobal('navigator', { mediaDevices: media })
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor(options: AudioContextOptions) {
          createContext(options)
          return context
        }
      },
    )
    vi.stubGlobal(
      'AudioWorkletNode',
      class {
        constructor(_context: AudioContext, name: string, options: AudioWorkletNodeOptions) {
          createWorklet(name, options)
        }
        port = port
        addEventListener = vi.fn()
      },
    )
    return { context, port, media, createContext, createWorklet }
  }

  function pendingMicrophone(deviceId?: string) {
    const { stream, track } = microphone(deviceId)
    const host = captureHost()
    let openMicrophone!: (stream: MediaStream) => void
    host.media.getUserMedia.mockReturnValue(
      new Promise((resolve) => {
        openMicrophone = resolve
      }),
    )
    return { ...host, track, openMicrophone: () => openMicrophone(stream) }
  }

  it('requests the microphone immediately and prepares audio processing while the device opens', async () => {
    const { openMicrophone, context, createContext, createWorklet } =
      pendingMicrophone('selected-mic')
    const recording = new PcmRecording('selected-mic', vi.fn(), 131)
    const starting = recording.start(vi.fn())
    try {
      expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({
        audio: {
          deviceId: { exact: 'selected-mic' },
          channelCount: 1,
          sampleSize: 16,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      })
      await Promise.resolve()
      expect(context.audioWorklet.addModule).toHaveBeenCalledTimes(1)
      expect(context.createMediaStreamSource).not.toHaveBeenCalled()
      expect(createContext).toHaveBeenCalledExactlyOnceWith({ sinkId: { type: 'none' } })
    } finally {
      openMicrophone()
      await starting
      await recording.dispose()
    }
    expect(createWorklet).toHaveBeenCalledExactlyOnceWith(
      'speech-pcm',
      expect.objectContaining({ numberOfOutputs: 0 }),
    )
  })

  it('closes the prepared audio context on cancellation and stops a late microphone grant', async () => {
    const { openMicrophone, context, track } = pendingMicrophone()
    const recording = new PcmRecording('', vi.fn(), 131)
    const starting = recording.start(vi.fn())
    const rejected = expect(starting).rejects.toMatchObject({ name: 'AbortError' })
    await Promise.resolve()
    await recording.dispose()
    try {
      expect(context.close).toHaveBeenCalledTimes(1)
    } finally {
      openMicrophone()
      await rejected
    }
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(context.createMediaStreamSource).not.toHaveBeenCalled()
  })

  it('falls back to automatic detection when a saved microphone is unavailable at startup', async () => {
    const { context, media } = captureHost()
    const automatic = microphone()
    media.getUserMedia.mockRejectedValueOnce(
      new DOMException('Device unavailable', 'NotFoundError'),
    )
    media.getUserMedia.mockResolvedValueOnce(automatic.stream)
    const recording = new PcmRecording('remote', vi.fn(), 131)
    try {
      await recording.start(vi.fn())
      expect(media.getUserMedia).toHaveBeenLastCalledWith({
        audio: expect.objectContaining({ deviceId: { exact: 'default' } }),
        video: false,
      })
      expect(context.createMediaStreamSource).toHaveBeenCalledExactlyOnceWith(automatic.stream)
    } finally {
      await recording.dispose()
    }
  })

  it('keeps one PCM processor across device changes and falls back when the selected track ends', async () => {
    const { context, media, port } = captureHost()
    const first = microphone()
    const second = microphone()
    const selected = microphone('headset')
    const recovered = microphone()
    const inputList = (label: string) => [
      { kind: 'audioinput', deviceId: 'default', groupId: label, label },
      { kind: 'audioinput', deviceId: 'headset', groupId: 'headset', label: 'Headset' },
    ]
    media.enumerateDevices.mockResolvedValue(inputList('Internal'))
    for (const { stream } of [first, second, selected, recovered]) {
      media.getUserMedia.mockResolvedValueOnce(stream)
    }
    const send = vi.fn().mockResolvedValue(undefined)
    const onError = vi.fn()
    const recording = new PcmRecording('', send, 131)
    try {
      await recording.start(onError)
      await vi.waitFor(() => expect(media.enumerateDevices).toHaveBeenCalledTimes(1))
      const post = (sequence: number) =>
        port.onmessage({
          data: {
            type: 'audio',
            sequence,
            offset: sequence,
            volume: 0.5,
            pcm: new Int16Array([1]).buffer,
          },
        })
      post(0)
      media.enumerateDevices.mockResolvedValue(inputList('Dock'))
      media.dispatchEvent(new Event('devicechange'))
      await vi.waitFor(() =>
        expect(context.createMediaStreamSource).toHaveBeenLastCalledWith(second.stream),
      )
      expect(first.track.stop).toHaveBeenCalledOnce()
      post(1)
      recording.selectMicrophone('headset')
      await vi.waitFor(() =>
        expect(context.createMediaStreamSource).toHaveBeenLastCalledWith(selected.stream),
      )
      expect(second.track.stop).toHaveBeenCalledOnce()
      selected.track.readyState = 'ended'
      selected.track.dispatchEvent(new Event('ended'))
      await vi.waitFor(() =>
        expect(context.createMediaStreamSource).toHaveBeenLastCalledWith(recovered.stream),
      )
      post(2)
      const ending = recording.stop()
      port.onmessage({ data: { type: 'end', samples: 3 } })
      await expect(ending).resolves.toBe(3)
      expect(send.mock.calls.map(([data]) => [data.sequence, data.offset])).toEqual([
        [0, 0],
        [1, 1],
        [2, 2],
      ])
      expect(context.audioWorklet.addModule).toHaveBeenCalledOnce()
      expect(context.close).not.toHaveBeenCalled()
      expect(onError).not.toHaveBeenCalled()
    } finally {
      await recording.dispose()
    }
  })

  it('finishes the current audio and releases a replacement granted after stop', async () => {
    const { context, media, port } = captureHost()
    const original = microphone()
    const late = microphone('late')
    let openReplacement!: (stream: MediaStream) => void
    media.getUserMedia.mockResolvedValueOnce(original.stream).mockReturnValueOnce(
      new Promise((resolve) => {
        openReplacement = resolve
      }),
    )
    const onError = vi.fn()
    const recording = new PcmRecording('', vi.fn(), 131)
    try {
      await recording.start(onError)
      recording.selectMicrophone('late')
      expect(media.getUserMedia).toHaveBeenCalledTimes(2)
      expect(original.track.stop).not.toHaveBeenCalled()
      const ending = recording.stop()
      port.onmessage({ data: { type: 'end', samples: 0 } })
      await expect(ending).resolves.toBe(0)
      openReplacement(late.stream)
      await vi.waitFor(() => expect(late.track.stop).toHaveBeenCalledOnce())
      expect(context.createMediaStreamSource).toHaveBeenCalledExactlyOnceWith(original.stream)
      expect(onError).not.toHaveBeenCalled()
    } finally {
      await recording.dispose()
    }
  })

  it('preserves the resampling phase across render blocks and a final short batch', () => {
    const samples: number[] = []
    const resampler = new PcmResampler(48000, (sample) => {
      samples.push(sample)
    })
    for (const input of [new Float32Array(128), new Float32Array(128), new Float32Array(2147)]) {
      resampler.push([input.fill(0.5)])
    }
    expect(samples).toHaveLength(801)
    expect(samples.every((sample) => sample === 16384)).toBe(true)
  })

  it('retains exactly the number of samples implied by fractional input rates', () => {
    const samples: number[] = []
    const resampler = new PcmResampler(44100, (sample) => {
      samples.push(sample)
    })
    for (let index = 0; index < 81; index++) resampler.push([new Float32Array(127)])
    expect(samples).toHaveLength(Math.floor((81 * 127 * 16000) / 44100))
  })

  it('does not acknowledge EOS before the final emitted sample is accepted', async () => {
    let acceptLastSample!: () => void
    const needsAck = new Promise<void>((resolve) => {
      acceptLastSample = resolve
    })
    const port = {
      onmessage: (_event: { data: unknown }) => {},
      postMessage: vi.fn(),
      close: vi.fn(),
    }
    const { stream } = microphone()
    const audioContext = {
      audioWorklet: { addModule: vi.fn().mockResolvedValue(undefined) },
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      destination: {},
      resume: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    }
    const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    })
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          return audioContext
        }
      },
    )
    vi.stubGlobal(
      'AudioWorkletNode',
      class {
        port = port
        connect = vi.fn()
        disconnect = vi.fn()
        addEventListener = vi.fn()
      },
    )
    const send = vi.fn(() => needsAck)
    const prepared = preparePcmContext()
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled()
    const recording = new PcmRecording('', send, 131, () => prepared)
    try {
      await recording.start(vi.fn())
      expect(audioContext.audioWorklet.addModule).toHaveBeenCalledTimes(1)
      const finalize = vi.fn()
      const ending = recording.stop().then(finalize)
      port.onmessage({
        data: { type: 'audio', sequence: 0, offset: 0, volume: 0, pcm: new Int16Array([4]).buffer },
      })
      port.onmessage({ data: { type: 'end', samples: 1 } })
      await Promise.resolve()
      await Promise.resolve()
      expect(send).toHaveBeenCalledTimes(1)
      expect(finalize).not.toHaveBeenCalled()
      expect(port.postMessage).not.toHaveBeenCalledWith('ack')
      acceptLastSample()
      await ending
      expect(finalize).toHaveBeenCalledWith(1)
      expect(port.postMessage).toHaveBeenCalledWith('ack')
    } finally {
      await recording.dispose()
      if (originalMediaDevices)
        Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices)
      else Reflect.deleteProperty(navigator, 'mediaDevices')
      vi.unstubAllGlobals()
    }
  })
})
