import assert from 'node:assert/strict'
import test from 'node:test'
import { DictationSegments } from '../dictation-segments.mjs'

class FrameVad {
  reset() {
    this.offset = 0
    this.start = null
    this.segments = []
  }

  acceptWaveform(samples) {
    if (samples.some(Boolean)) this.start ??= this.offset
    else this.flush()
    this.offset += samples.length
  }

  isDetected() {
    return this.start !== null
  }
  isEmpty() {
    return !this.segments.length
  }
  front() {
    return this.segments[0]
  }
  pop() {
    this.segments.shift()
  }

  flush() {
    if (this.start === null) return
    this.segments.push({ start: this.start, samples: new Float32Array(this.offset - this.start) })
    this.start = null
  }
}

function speech(samples) {
  const pcm = Buffer.alloc(samples * 2)
  for (let offset = 0; offset < pcm.length; offset += 2) pcm.writeInt16LE(1000, offset)
  return pcm
}

test('preview replaces only the current utterance, including an exact one-sample tail', () => {
  const stream = new DictationSegments(new FrameVad(), (samples) => String(samples.length), {
    firstPartial: 512,
    onset: 512,
    preRoll: 0,
  })
  stream.push(speech(512))
  assert.deepEqual(stream.preview().partial, { id: 0, end: 512, text: '512' })
  stream.push(speech(512))
  assert.deepEqual(stream.preview().partial, { id: 0, end: 1024, text: '1024' })
  stream.push(Buffer.alloc(1024))
  stream.push(speech(513))
  assert.deepEqual(stream.preview().partial, { id: 1, end: 2049, text: '513' })
  assert.deepEqual(stream.finish().sealed, [
    { id: 0, start: 0, end: 1024, text: '1024' },
    { id: 1, start: 1536, end: 2049, text: '513' },
  ])
})

test('continuous speech resumes at each non-overlapping hard cut', () => {
  const stream = new DictationSegments(new FrameVad(), (samples) => String(samples.length), {
    segmentLimit: 1024,
    onset: 512,
    preRoll: 0,
  })
  stream.push(speech(2500))
  assert.deepEqual(
    stream.finish().sealed.map(({ start, end }) => [start, end]),
    [
      [0, 1024],
      [1024, 2048],
      [2048, 2500],
    ],
  )
})

test('silence and an empty recording have no recognized segments', () => {
  for (const pcm of [Buffer.alloc(0), Buffer.alloc(2000)]) {
    const stream = new DictationSegments(new FrameVad(), () => assert.fail('Unexpected decode'))
    stream.push(pcm)
    assert.deepEqual(stream.finish().sealed, [])
  }
})
