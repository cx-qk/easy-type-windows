export class Recording {
  constructor(onDispose: () => void, deviceId?: string)
  start(onError?: (error: Error) => void): Promise<void>
  stop(maxDurationSeconds: number): Promise<Uint8Array>
  dispose(): Promise<void>
  amplitude(): number
  deviceInfo(): { label: string; groupId: string } | undefined
}
export function audioBase64(bytes: Uint8Array): string
export function encodeWave(samples: Float32Array): Uint8Array
export class RecordingError extends Error {
  kind: string
}
