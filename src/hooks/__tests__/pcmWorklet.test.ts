import { describe, expect, it, vi } from 'vitest'
import { PcmResampler } from '../../lib/pcm-worklet.js'
import { PcmRecording, preparePcmContext } from '../../lib/pcmRecording'

describe('Microphone PCM input', () => {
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
    const stream = { getTracks: () => [] }
    const audioContext = {
      audioWorklet: { addModule: vi.fn().mockResolvedValue(undefined) },
      createMediaStreamSource: () => ({ connect: vi.fn() }),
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
