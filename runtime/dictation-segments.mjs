export const sampleRate = 16000
export const maximumSamples = 131 * sampleRate
const frameLength = 512

export class DictationSegments {
  constructor(vad, decode, options = {}) {
    this.vad = vad
    this.decode = decode
    this.preRoll = options.preRoll ?? 5120
    this.onset = options.onset ?? 4000
    this.firstPartial = options.firstPartial ?? 9600
    this.segmentLimit = options.segmentLimit ?? 8 * sampleRate
    this.audio = new Float32Array(maximumSamples)
    this.length = 0
    this.fed = 0
    this.consumed = 0
    this.speechStart = null
    this.partialEnd = 0
    this.segments = []
    this.finished = false
    vad.reset()
  }

  push(pcm) {
    if (this.finished || pcm.length % 2 || this.length + pcm.length / 2 > this.audio.length) {
      throw new Error('Invalid dictation audio chunk')
    }
    for (let offset = 0; offset < pcm.length; offset += 2) {
      this.audio[this.length++] = pcm.readInt16LE(offset) / 32768
    }
    while (this.fed + frameLength <= this.length) {
      const frame = this.audio.subarray(this.fed, this.fed + frameLength)
      this.feed(frame, this.fed + frameLength)
    }
    return this.snapshot()
  }

  feed(frame, end) {
    this.vad.acceptWaveform(frame)
    this.fed = end
    this.drain()
    if (!this.vad.isDetected()) return
    this.speechStart ??= Math.max(this.consumed, end - this.onset - this.preRoll)
    if (end - this.speechStart >= this.segmentLimit) {
      const cut = this.speechStart + this.segmentLimit
      this.seal(this.speechStart, cut)
      this.speechStart = cut
    }
  }

  drain(finishing = false) {
    while (!this.vad.isEmpty()) {
      const segment = this.vad.front(false)
      this.vad.pop()
      // The first segment includes onset padding for the cold detector. Later
      // segments keep their VAD landmarks so silence does not skew mixed speech.
      const padding = this.segments.length === 0 ? this.preRoll : 0
      const start = Math.max(this.consumed, segment.start - padding)
      const vadEnd = segment.start + segment.samples.length
      let end = Math.min(this.length, vadEnd)
      if (finishing && this.speechStart !== null) end = this.length
      const fromVad =
        start >= segment.start && end <= vadEnd
          ? segment.samples.subarray(start - segment.start, end - segment.start)
          : undefined
      this.seal(start, end, fromVad)
      this.speechStart = null
    }
  }

  seal(start, end, samples = this.audio.subarray(start, end)) {
    if (end <= start) return
    const text = this.decode(samples).trim()
    this.segments.push({ id: this.segments.length, start, end, text })
    this.consumed = end
    this.partialEnd = 0
  }

  snapshot(partial = null) {
    return { sealed: this.segments.slice(), partial }
  }

  preview() {
    const start = this.speechStart
    const end = this.length
    if (
      this.finished ||
      start === null ||
      end - start < this.firstPartial ||
      end <= this.partialEnd
    ) {
      return this.snapshot()
    }
    const text = this.decode(this.audio.subarray(start, end)).trim()
    this.partialEnd = end
    return this.snapshot({ id: this.segments.length, end, text })
  }

  finish() {
    if (this.finished) throw new Error('Dictation has already ended')
    this.finished = true
    if (this.fed < this.length) {
      const frame = new Float32Array(frameLength)
      frame.set(this.audio.subarray(this.fed, this.length))
      // The detector can use the zero-padded frame, but ASR gets real samples only.
      this.vad.acceptWaveform(frame)
      this.fed = this.length
      this.drain(true)
    }
    this.vad.flush()
    this.drain(true)
    return this.snapshot()
  }
}
