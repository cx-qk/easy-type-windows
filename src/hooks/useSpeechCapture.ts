import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { Recording, audioBase64 } from '../lib/speechAudio'
import { listMicrophones, previouslySelectedMicrophone } from '../lib/microphone'
import { type AudioPacket, PcmRecording, preparePcmContext } from '../lib/pcmRecording'
import { isWindowsPlatform, useAppStore } from '../stores/appStore'

interface Request {
  id: string
  action: 'start' | 'stop' | 'cancel'
  maxSeconds?: number
  pcm?: boolean
}
interface Session {
  recording: Recording | PcmRecording
  starting: Promise<void>
  ending: boolean
  meter?: ReturnType<typeof setInterval>
}

// The capture host is unique. Play each cue only once across all windows.
function playCue(start: boolean) {
  if (!useAppStore.getState().savedConfig?.recording_sounds || typeof AudioContext === 'undefined') return
  try {
    const audio = new AudioContext()
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    const now = audio.currentTime
    osc.frequency.setValueAtTime(start ? 540 : 800, now)
    osc.frequency.exponentialRampToValueAtTime(start ? 800 : 540, now + 0.09)
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(0.065, now + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12)
    osc.connect(gain).connect(audio.destination)
    osc.onended = () => { void audio.close() }
    void audio.resume().catch(() => audio.close())
    osc.start()
    osc.stop(now + 0.13)
  } catch { /* Feedback must not interrupt capture. */ }
}

// The hidden-capable main WebView owns the microphone and capture lifecycle.
export function useSpeechCapture() {
  useEffect(() => {
    const sessions = new Map<string, Session>()
    let disposed = false
    let preparedContext: Promise<AudioContext> | undefined
    const warmAudio = () => {
      if (
        disposed ||
        preparedContext ||
        !isWindowsPlatform() ||
        typeof AudioContext === 'undefined'
      )
        return
      const preparing = preparePcmContext()
      preparedContext = preparing
      void preparing.catch(() => {
        if (preparedContext === preparing) preparedContext = undefined
      })
    }
    const takePreparedContext = () => {
      const prepared = preparedContext
      preparedContext = undefined
      return prepared
    }
    let hostReady = false
    let standby: { recording: PcmRecording; starting: Promise<void> } | undefined
    const releaseStandby = () => {
      const previous = standby
      standby = undefined
      void previous?.recording.dispose().catch(() => {})
    }
    const selectedDevice = () =>
      (useAppStore.getState().savedConfig?.microphone_device ?? previouslySelectedMicrophone())?.id ?? ''
    const prepareInput = () => {
      if (disposed || !hostReady || sessions.size) return
      if (!isWindowsPlatform() || !useAppStore.getState().savedConfig?.microphone_pre_roll) {
        releaseStandby()
        warmAudio()
        return
      }
      if (standby) return
      const recording = new PcmRecording(selectedDevice(), async () => {}, 131, takePreparedContext)
      const unavailable = () => {
        if (standby?.recording !== recording) return
        releaseStandby()
        // Fall back to ordinary acquisition on the next key press.
        warmAudio()
      }
      const starting = recording.start(unavailable, true)
      standby = { recording, starting }
      void starting.catch(unavailable)
    }

    const fail = async (id: string, error: unknown) => {
      const session = sessions.get(id)
      // A cancelled or replaced acquisition may reject after its successor starts.
      // Its native session was already released by cancellation; do not report it again.
      if (!session) return
      session.ending = true
      sessions.delete(id)
      clearInterval(session.meter)
      await session.recording.dispose().catch(() => {})
      prepareInput()
      const kind = error instanceof Error && 'kind' in error ? String(error.kind) : ''
      const message =
        kind === 'permission'
          ? '请允许 Easy Type 使用麦克风'
          : kind === 'deviceMissing'
            ? '没有找到所选麦克风'
            : String(error)
      await invoke('speech_capture_failed', { id, error: message })
    }
    const handle = async ({ id, action, maxSeconds = 131, pcm = false }: Request) => {
      if (action === 'start') {
        if (disposed || sessions.has(id)) return
        const armed = pcm ? standby : undefined
        if (armed) standby = undefined
        else releaseStandby()
        const send = async (packet: AudioPacket) => {
          await invoke('speech_capture_pcm', {
            id,
            sequence: packet.sequence,
            offset: packet.offset,
            audioBase64: audioBase64(new Uint8Array(packet.pcm)),
          })
        }
        const recording = armed?.recording ?? (pcm
          ? new PcmRecording(selectedDevice(), send, maxSeconds, takePreparedContext)
          : new Recording(selectedDevice(), maxSeconds))
        const session: Session = { recording, starting: Promise.resolve(), ending: false }
        sessions.set(id, session)
        const onError = (error: Error) => { void fail(id, error) }
        session.starting = armed
          ? armed.starting.then(() => {
              if (!disposed && sessions.get(id) === session) armed.recording.begin(send, onError)
            })
          : recording.start(onError)
        await session.starting
        if (disposed || sessions.get(id) !== session) {
          await recording.dispose()
          return
        }
        if (session.ending) return
        void listMicrophones().catch(() => {})
        // The native side marks PCM capture ready when it accepts the first audio packet.
        if (!pcm) await invoke('speech_capture_ready', { id })
        // WAV startup acknowledgement can settle after a stop/cancel event or unmount.
        if (disposed || session.ending || sessions.get(id) !== session) return
        session.meter = setInterval(() => {
          void invoke('speech_capture_volume', { id, volume: recording.amplitude() }).catch(
            () => {},
          )
        }, 50)
      } else {
        const session = sessions.get(id)
        if (!session) return
        if (session.ending && action !== 'cancel') return
        session.ending = true
        clearInterval(session.meter)
        if (action === 'cancel') {
          sessions.delete(id)
          await session.recording.dispose()
          prepareInput()
          return
        }
        try {
          await session.starting
          clearInterval(session.meter)
          if (disposed || sessions.get(id) !== session) return
          if (session.recording instanceof PcmRecording) {
            const samples = await session.recording.stop()
            if (disposed || sessions.get(id) !== session) return
            await invoke('speech_capture_end', { id, samples })
          } else {
            const wav = await session.recording.stop()
            if (disposed || sessions.get(id) !== session) return
            await invoke('speech_capture_complete', { id, wavBase64: audioBase64(wav) })
          }
        } catch (error) {
          await fail(id, error)
        } finally {
          clearInterval(session.meter)
          await session.recording.dispose().catch(() => {})
          if (sessions.get(id) === session) sessions.delete(id)
          prepareInput()
        }
      }
    }
    const ready = listen<Request>('speech:capture', (event) => {
      void handle(event.payload).catch((error) => fail(event.payload.id, error))
    })
    const unsubscribeConfig = useAppStore.subscribe((state, previous) => {
      if (state.pipelineState !== previous.pipelineState) {
        if (state.pipelineState === 'recording') playCue(true)
        else if (previous.pipelineState === 'recording') playCue(false)
      }
      if (state.savedConfig?.microphone_pre_roll !== previous.savedConfig?.microphone_pre_roll) {
        prepareInput()
      }
      const device = state.savedConfig?.microphone_device?.id ?? ''
      if (device === (previous.savedConfig?.microphone_device?.id ?? '')) return
      standby?.recording.selectMicrophone(device)
      for (const { recording, ending } of sessions.values()) {
        if (!ending && recording instanceof PcmRecording) recording.selectMicrophone(device)
      }
    })
    void ready
      .then(async () => {
        if (!disposed) {
          await invoke('speech_capture_host_ready')
          hostReady = true
          prepareInput()
        }
      })
      .catch(console.error)
    return () => {
      disposed = true
      unsubscribeConfig()
      releaseStandby()
      void takePreparedContext()
        ?.then((context) => context.close())
        .catch(() => {})
      void ready.then((unlisten) => unlisten())
      for (const session of sessions.values()) {
        session.ending = true
        clearInterval(session.meter)
        void session.recording.dispose().catch(() => {})
      }
      sessions.clear()
    }
  }, [])
}
