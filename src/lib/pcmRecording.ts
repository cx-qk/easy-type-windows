import workletUrl from './pcm-worklet.js?url&no-inline'
import { defaultMicrophoneId, readMicrophoneInputs } from './microphone'

export type AudioPacket = {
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

type InputTarget = { deviceId: string; defaultKey?: string }
type OpenInput = { stream: MediaStream; track: MediaStreamTrack; deviceId: string }
type ConnectedInput = OpenInput & { source: MediaStreamAudioSourceNode; defaultKey?: string }

const captureContextOptions: AudioContextOptions & { sinkId: { type: 'none' } } = {
  sinkId: { type: 'none' },
}

function releaseStream(stream?: MediaStream) {
  stream?.getTracks().forEach((track) => track.stop())
}

export async function preparePcmContext() {
  const context = new AudioContext(captureContextOptions)
  try {
    await context.audioWorklet.addModule(workletUrl)
    return context
  } catch (error) {
    await context.close().catch(() => {})
    throw error
  }
}

export class PcmRecording {
  private startingStream?: MediaStream
  private input?: ConnectedInput
  private context?: AudioContext
  private node?: AudioWorkletNode
  private readonly lifetime = new AbortController()
  private stopping = false
  private nextInput?: InputTarget
  private switching = false
  private deviceChange = 0
  private onError?: (error: Error) => void
  private pending = Promise.resolve()
  private end?: number
  private notifyEnd?: () => void
  private volume = 0
  private disposal?: Promise<unknown>

  constructor(
    private deviceId: string,
    private send: (packet: AudioPacket) => Promise<void>,
    private readonly maxSeconds: number,
    private readonly takePreparedContext?: () => Promise<AudioContext> | undefined,
  ) {}

  private abortIfDisposed() {
    this.lifetime.signal.throwIfAborted()
  }

  private acceptsInput() {
    return !this.stopping && !this.lifetime.signal.aborted && this.end === undefined
  }

  private async openInput(deviceId: string): Promise<OpenInput> {
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: { exact: deviceId },
          channelCount: 1,
          sampleSize: 16,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      })
    } catch (error) {
      if (error instanceof DOMException) {
        const missing = ['NotFoundError', 'OverconstrainedError'].includes(error.name)
        if (
          this.acceptsInput() &&
          deviceId !== defaultMicrophoneId &&
          (missing || ['NotReadableError', 'AbortError'].includes(error.name))
        ) {
          return this.openInput(defaultMicrophoneId)
        }
        const kind =
          error.name === 'NotAllowedError' ? 'permission' : missing ? 'deviceMissing' : ''
        if (kind) {
          const mapped = new Error(error.message)
          throw Object.assign(mapped, { kind })
        }
      }
      throw error
    }
    const track = stream.getAudioTracks()[0]
    if (!this.acceptsInput() || !track || track.readyState === 'ended') {
      releaseStream(stream)
      this.abortIfDisposed()
      throw Object.assign(new Error('No live microphone track'), { kind: 'deviceMissing' })
    }
    return { stream, track, deviceId }
  }

  private connectInput(
    opened: OpenInput,
    context: AudioContext,
    node: AudioWorkletNode,
    defaultKey?: string,
  ) {
    const source = context.createMediaStreamSource(opened.stream)
    const previous = this.input
    // Keep the PCM processor and recognition session running across source changes.
    source.connect(node)
    this.input = { ...opened, source, defaultKey }
    if (previous) node.port.postMessage('reset')
    opened.track.addEventListener(
      'mute',
      () => {
        if (this.input?.track === opened.track) node.port.postMessage('reset')
      },
      { signal: this.lifetime.signal },
    )
    previous?.source.disconnect()
    releaseStream(previous?.stream)
    opened.track.addEventListener(
      'ended',
      () => {
        if (this.input?.track === opened.track) this.queueInput({ deviceId: defaultMicrophoneId })
      },
      { once: true, signal: this.lifetime.signal },
    )
  }

  private refreshInputs = async () => {
    const revision = ++this.deviceChange
    const inputs = await readMicrophoneInputs()
    if (revision !== this.deviceChange || !this.acceptsInput() || !inputs.length) return
    const systemInput = inputs.find(({ deviceId }) => deviceId === defaultMicrophoneId)
    const deviceId = inputs.some(({ deviceId }) => deviceId === this.deviceId)
      ? this.deviceId
      : defaultMicrophoneId
    this.queueInput({
      deviceId,
      defaultKey: systemInput && JSON.stringify([systemInput.groupId, systemInput.label]),
    })
  }

  selectMicrophone(deviceId: string) {
    if (deviceId === this.deviceId) return
    this.deviceId = deviceId
    this.queueInput({ deviceId: deviceId || defaultMicrophoneId })
    void this.refreshInputs()
  }

  private queueInput(target: InputTarget) {
    if (!this.input || !this.context || !this.node || !this.acceptsInput()) return
    this.nextInput = target
    if (this.switching) return
    this.switching = true
    void this.switchInput(this.context, this.node)
  }

  private takeInput() {
    const target = this.nextInput!
    this.nextInput = undefined
    return target
  }

  private async switchInput(context: AudioContext, node: AudioWorkletNode) {
    try {
      while (this.nextInput && this.input && this.acceptsInput()) {
        const target = this.takeInput()
        const current = this.input
        const sameDefault =
          !target.defaultKey || !current.defaultKey || target.defaultKey === current.defaultKey
        if (
          current.track.readyState === 'live' &&
          target.deviceId === current.deviceId &&
          (target.deviceId !== defaultMicrophoneId || sameDefault)
        ) {
          current.defaultKey = target.defaultKey ?? current.defaultKey
          continue
        }
        let opened: OpenInput | undefined
        try {
          opened = await this.openInput(target.deviceId)
          const pending = this.nextInput
          if (!this.acceptsInput() || (pending && pending.deviceId !== target.deviceId)) {
            releaseStream(opened.stream)
            continue
          }
          this.connectInput(opened, context, node, target.defaultKey)
        } catch (error) {
          releaseStream(opened?.stream)
          if (this.acceptsInput() && !this.nextInput && current.track.readyState === 'ended') {
            this.onError?.(error instanceof Error ? error : new Error(String(error)))
          }
        }
      }
    } finally {
      this.switching = false
    }
  }

  private async acquireContext() {
    let context = await this.takePreparedContext?.()?.catch(() => undefined)
    if (context && this.lifetime.signal.aborted) await context.close()
    this.abortIfDisposed()
    if (context) {
      this.context = context
    } else {
      context = new AudioContext(captureContextOptions)
      this.context = context
      await context.audioWorklet.addModule(workletUrl)
    }
    this.abortIfDisposed()
    return context
  }

  begin(send: (packet: AudioPacket) => Promise<void>, onError: (error: Error) => void) {
    this.abortIfDisposed()
    if (!this.node) throw new Error('Microphone is not ready')
    this.send = send
    this.onError = onError
    this.node.port.postMessage('begin')
  }

  async start(onError: (error: Error) => void, standby = false) {
    this.abortIfDisposed()
    this.onError = onError
    const initialDevice = this.deviceId
    // Request the device first, but prepare the worklet while it is opening.
    // Avoid loading the module only after microphone access has been granted.
    const [opened, context] = await Promise.all([
      this.openInput(initialDevice || defaultMicrophoneId).then((input) => {
        if (this.lifetime.signal.aborted) releaseStream(input.stream)
        this.abortIfDisposed()
        this.startingStream = input.stream
        return input
      }),
      this.acquireContext(),
    ]).catch(async (error) => {
      await this.dispose()
      throw error
    })
    this.abortIfDisposed()
    const node = new AudioWorkletNode(context, 'speech-pcm', {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      processorOptions: {
        maximumSamples: Math.floor(this.maxSeconds * 16000),
        preRollSamples: standby ? 12800 : 0, // 0.8 seconds at 16 kHz
      },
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
          if (!this.lifetime.signal.aborted) this.onError?.(error)
        })
    }
    node.addEventListener(
      'processorerror',
      () => {
        if (!this.lifetime.signal.aborted && this.end === undefined) {
          this.onError?.(new Error('Microphone audio processor stopped'))
        }
      },
      { signal: this.lifetime.signal },
    )
    this.connectInput(opened, context, node)
    this.startingStream = undefined
    navigator.mediaDevices.addEventListener?.('devicechange', this.refreshInputs, {
      signal: this.lifetime.signal,
    })
    if (initialDevice !== this.deviceId)
      this.queueInput({ deviceId: this.deviceId || defaultMicrophoneId })
    void this.refreshInputs()
    await context.resume()
    this.abortIfDisposed()
  }

  amplitude() {
    return this.volume
  }

  async stop() {
    this.stopping = true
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
    this.node?.port.close()
    this.input?.source.disconnect()
    releaseStream(this.input?.stream)
    releaseStream(this.startingStream)
    this.disposal = this.context?.close() ?? Promise.resolve()
    return this.disposal
  }
}
