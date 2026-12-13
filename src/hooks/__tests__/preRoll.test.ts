import { afterEach, describe, expect, it, vi } from 'vitest'

type Packet = { type: string; sequence: number; offset: number; pcm: ArrayBuffer }
type Processor = {
  port: { onmessage: (event: { data: string }) => void }
  process: (inputs: Float32Array[][]) => void
}

async function processor(preRollSamples = 12800) {
  const packets: Packet[] = []
  const register = vi.fn()
  vi.stubGlobal('sampleRate', 16000)
  vi.stubGlobal('registerProcessor', register)
  vi.stubGlobal('AudioWorkletProcessor', class {
    port = { postMessage: (data: Packet) => packets.push(data) }
  })
  vi.resetModules()
  await import('../../lib/pcm-worklet.js')
  const Worklet = register.mock.calls[0][1]
  const node: Processor = new Worklet({ processorOptions: { maximumSamples: 131 * 16000, preRollSamples } })
  const send = (data: string) => node.port.onmessage({ data })
  const push = (start: number, size: number) =>
    node.process([[Float32Array.from({ length: size }, (_, i) => (start + i) / 32767)]])
  const finish = () => {
    send('stop')
    node.process([])
    const samples: number[] = []
    for (const [index, packet] of packets.entries()) {
      if (packet.type === 'end') break
      expect(packet.type).toBe('audio')
      expect(packet.sequence).toBe(index)
      expect(packet.offset).toBe(samples.length)
      samples.push(...new Int16Array(packet.pcm))
      send('ack')
    }
    expect(packets[packets.length - 1]).toEqual({ type: 'end', samples: samples.length })
    return samples
  }
  return { packets, send, push, finish }
}

describe('Microphone pre-roll', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keeps only 800 ms locally and joins it to live audio without gaps under backpressure', async () => {
    const { packets, send, push, finish } = await processor()
    push(0, 16000)
    expect(packets).toHaveLength(0)
    send('begin')
    send('begin')
    push(16000, 12003)
    expect(packets).toHaveLength(4)
    expect(finish()).toEqual(Array.from({ length: 24803 }, (_, i) => 3200 + i))
  })

  it('drops the prior device and does not pad a partially filled buffer', async () => {
    const { send, push, finish } = await processor()
    push(0, 14000)
    send('reset')
    push(20, 3)
    send('begin')
    push(23, 2)
    expect(finish()).toEqual([20, 21, 22, 23, 24])
  })

  it('starts ordinary capture with a 10 ms packet without waiting for begin', async () => {
    const { packets, push, finish } = await processor(0)
    push(0, 159)
    expect(packets).toHaveLength(0)
    push(159, 1)
    expect(packets).toHaveLength(1)
    expect(finish()).toHaveLength(160)
  })
})
