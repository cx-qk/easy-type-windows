export class PcmResampler {
  constructor(inputRate, emit) {
    this.inputRate = inputRate
    this.emit = emit
    this.phase = 0
    this.sum = 0
  }

  push(channels) {
    for (let index = 0; index < channels[0].length; index++) {
      let level = 0
      for (const channel of channels) level += channel[index]
      level /= channels.length
      let remaining = 16000
      while (remaining > 0) {
        const weight = Math.min(remaining, this.inputRate - this.phase)
        this.phase += weight
        this.sum += level * weight
        remaining -= weight
        if (this.phase === this.inputRate) {
          const sample = Math.max(-1, Math.min(1, this.sum / this.inputRate))
          this.phase = 0
          this.sum = 0
          if (this.emit(Math.round(sample * (sample < 0 ? 32768 : 32767))) === false) return
        }
      }
    }
  }
}

if (typeof globalThis.AudioWorkletProcessor === 'function') {
  class SpeechPcmProcessor extends globalThis.AudioWorkletProcessor {
    constructor({ processorOptions }) {
      super()
      this.limit = processorOptions.maximumSamples
      this.count = 0
      this.size = 0
      this.sequence = 0
      this.batch = new Int16Array(800)
      this.queue = []
      this.outstanding = 0
      this.energy = 0
      this.stopping = false
      this.sealed = false
      const capacity = processorOptions.preRollSamples ?? 0
      this.history = capacity ? new Int16Array(capacity) : null
      this.cursor = 0
      this.filled = 0
      this.maxQueued = 21 + Math.ceil(capacity / this.batch.length)
      this.resampler = new PcmResampler(globalThis.sampleRate, (value) => {
        if (!this.history) return this.append(value)
        // During standby, no packets leave the audio thread.
        this.history[this.cursor] = value
        this.cursor = (this.cursor + 1) % this.history.length
        if (this.filled < this.history.length) this.filled++
      })
      this.port.onmessage = ({ data }) => {
        if (data === 'reset' && this.history) this.clearHistory()
        if (data === 'begin' && this.history && !this.stopping) this.begin()
        if (data === 'stop') this.stopping = true
        if (data === 'ack') {
          this.outstanding--
          this.drain()
        }
      }
    }

    clearHistory() {
      this.history.fill(0)
      this.cursor = this.filled = 0
      this.resampler.phase = this.resampler.sum = 0
    }

    begin() {
      const history = this.history
      this.history = null
      const oldest = this.filled === history.length ? this.cursor : 0
      for (let i = 0; i < this.filled; i++) {
        if (!this.append(history[(oldest + i) % history.length])) break
      }
      history.fill(0)
      if (!this.sealed) this.enqueue()
    }

    append(value) {
      if (this.sealed) return false
      this.batch[this.size++] = value
      this.energy += (value / 32768) ** 2
      this.count++
      // A short first packet confirms capture early. Subsequent packets are 50 ms.
      if (this.size === this.batch.length || (!this.sequence && this.size === 160)) this.enqueue()
      if (this.count === this.limit && !this.sealed) this.seal()
      return !this.sealed
    }

    enqueue() {
      if (!this.size) return
      if (this.queue.length >= this.maxQueued) {
        this.sealed = true
        this.failed = true
        this.queue.length = 0
        this.port.postMessage({ type: 'error', message: 'Microphone audio queue is full' })
        return
      }
      const samples = this.batch.slice(0, this.size)
      this.queue.push({
        type: 'audio',
        sequence: this.sequence++,
        offset: this.count - this.size,
        volume: Math.min(1, Math.sqrt(this.energy / this.size) * 4),
        pcm: samples.buffer,
      })
      this.size = 0
      this.energy = 0
      this.drain()
    }

    drain() {
      while (this.queue.length && this.outstanding < 4) {
        const packet = this.queue.shift()
        this.outstanding++
        this.port.postMessage(packet, [packet.pcm])
      }
      if (this.sealed && !this.queue.length && !this.failed && !this.sentEnd) {
        this.sentEnd = true
        this.port.postMessage({ type: 'end', samples: this.count })
      }
    }

    seal() {
      this.sealed = true
      this.enqueue()
      this.drain()
    }

    process(inputs) {
      if (this.stopping && !this.sealed) this.seal()
      if (this.history && this.filled && !inputs[0]?.length) this.clearHistory()
      if (!this.sealed && inputs[0]?.length) this.resampler.push(inputs[0])
      // Keep receiving input while a recording switches between microphones.
      return true
    }
  }

  globalThis.registerProcessor('speech-pcm', SpeechPcmProcessor)
}
