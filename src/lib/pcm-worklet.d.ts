export class PcmResampler {
  constructor(inputRate: number, emit: (sample: number) => boolean | void)
  push(channels: Float32Array[]): void
}
