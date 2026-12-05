import workletUrl from './pcm-worklet.js?url&no-inline'

type AudioPacket = {
  type: 'audio'
  sequence: number
  offset: number
  pcm: ArrayBuffer
  volume: number
}
type WorkletPacket =
  | AudioPacket
  | { type: 'end'; samples: number }
  | { type: 'error'; message: string }

export async function preparePcmContext() {
  const context = new AudioContext()
  try {
    await context.audioWorklet.addModule(workletUrl)
    return context
  } catch (error) {
    await context.close().catch(() => {})
    throw error
  }
}

export class PcmRecording {
  private stream?: MediaStream
  private context?: AudioContext
  private node?: AudioWorkletNode
  private readonly lifetime = new AbortController()
  private pending = Promise.resolve()
  private end?: number
  private notifyEnd?: () => void
  private volume = 0
  private disposal?: Promise<unknown>

  constructor(
    private readonly deviceId: string,
    private readonly send: (packet: AudioPacket) => Promise<void>,
    private readonly maxSeconds: number,
    private readonly takePreparedContext?: () => Promise<AudioContext> | undefined,
  ) {}

  private abortIfDisposed() {
    this.lifetime.signal.throwIfAborted()
  }

  private async acquireStream() {
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          ...(this.deviceId ? { deviceId: { exact: this.deviceId } } : {}),
        },
        video: false,
      })
    } catch (error) {
      if (error instanceof DOMException) {
        const kind =
          error.name === 'NotAllowedError'
            ? 'permission'
            : ['NotFoundError', 'OverconstrainedError'].includes(error.name)
              ? 'deviceMissing'
              : ''
        if (kind) {
          const mapped = new Error(error.message)
          throw Object.assign(mapped, { kind })
        }
      }
      throw error
    }
    if (this.lifetime.signal.aborted) {
      stream.getTracks().forEach((track) => track.stop())
      this.abortIfDisposed()
    }
    this.stream = stream
    return stream
  }

  private async acquireContext() {
    let context = await this.takePreparedContext?.()?.catch(() => undefined)
    if (context && this.lifetime.signal.aborted) await context.close()
    this.abortIfDisposed()
    if (context) {
      this.context = context
    } else {
      context = new AudioContext()
      this.context = context
      await context.audioWorklet.addModule(workletUrl)
    }
    this.abortIfDisposed()
    return context
  }

  async start(onError: (error: Error) => void) {
    this.abortIfDisposed()
    // Request the device first, but prepare the worklet while it is opening.
    // Avoid loading the module only after microphone access has been granted.
    const [stream, context] = await Promise.all([
      this.acquireStream(),
      this.acquireContext(),
    ]).catch(async (error) => {
      await this.dispose()
      throw error
    })
    this.abortIfDisposed()
    const node = new AudioWorkletNode(context, 'speech-pcm', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: { maximumSamples: Math.floor(this.maxSeconds * 16000) },
    })
    this.node = node
    node.port.onmessage = ({ data }: MessageEvent<WorkletPacket>) => {
      this.pending = this.pending
        .then(async () => {
          this.abortIfDisposed()
          if (data.type === 'error') throw new Error(data.message)
          if (data.type === 'end') {
            this.end = data.samples
            this.notifyEnd?.()
            return
          }
          this.volume = data.volume
          await this.send(data)
          node.port.postMessage('ack')
        })
        .catch((error) => {
          if (!this.lifetime.signal.aborted) onError(error)
        })
    }
    const interrupted = () => {
      if (!this.lifetime.signal.aborted && this.end === undefined) {
        onError(new Error('Microphone audio was interrupted'))
      }
    }
    node.addEventListener('processorerror', interrupted, { signal: this.lifetime.signal })
    for (const track of stream.getTracks()) {
      track.addEventListener('ended', interrupted, { signal: this.lifetime.signal })
    }
    context.createMediaStreamSource(stream).connect(node)
    node.connect(context.destination)
    await context.resume()
    this.abortIfDisposed()
  }

  amplitude() {
    return this.volume
  }

  async stop() {
    if (this.end === undefined) {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Microphone tail timed out')), 8000)
        this.notifyEnd = () => {
          clearTimeout(timeout)
          resolve()
        }
        this.node?.port.postMessage('stop')
      })
    }
    this.abortIfDisposed()
    return this.end as number
  }

  async dispose() {
    if (this.disposal) return this.disposal
    this.lifetime.abort()
    this.notifyEnd?.()
    this.node?.disconnect()
    this.node?.port.close()
    this.stream?.getTracks().forEach((track) => track.stop())
    this.disposal = this.context?.close() ?? Promise.resolve()
    return this.disposal
  }
}
