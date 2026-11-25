import { PcmRecording } from './pcmRecording'

export function audioBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  }
  return btoa(binary)
}

export class Recording {
  private readonly chunks: Uint8Array[] = []
  private readonly capture: PcmRecording

  constructor(deviceId: string, maxSeconds: number) {
    this.capture = new PcmRecording(
      deviceId,
      async ({ pcm }) => {
        this.chunks.push(new Uint8Array(pcm))
      },
      maxSeconds,
    )
  }

  start(onError: (error: Error) => void) {
    return this.capture.start(onError)
  }

  amplitude() {
    return this.capture.amplitude()
  }

  async stop(): Promise<Uint8Array> {
    const samples = await this.capture.stop()
    const wav = new Uint8Array(44 + samples * 2)
    const header = new DataView(wav.buffer)
    wav.set(new TextEncoder().encode('RIFF'), 0)
    header.setUint32(4, wav.length - 8, true)
    wav.set(new TextEncoder().encode('WAVEfmt '), 8)
    header.setUint32(16, 16, true)
    header.setUint16(20, 1, true)
    header.setUint16(22, 1, true)
    header.setUint32(24, 16000, true)
    header.setUint32(28, 32000, true)
    header.setUint16(32, 2, true)
    header.setUint16(34, 16, true)
    wav.set(new TextEncoder().encode('data'), 36)
    header.setUint32(40, wav.length - 44, true)
    let position = 44
    for (const chunk of this.chunks) {
      wav.set(chunk, position)
      position += chunk.length
    }
    if (position !== wav.length) throw new Error('Incomplete microphone audio')
    return wav
  }

  async dispose() {
    this.chunks.length = 0
    await this.capture.dispose()
  }
}
