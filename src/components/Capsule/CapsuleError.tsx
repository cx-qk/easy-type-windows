import { useEffect, useState } from 'react'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { Check, Copy, X } from 'lucide-react'
import { motion } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '../../stores/appStore'

export function CapsuleError() {
  const { t } = useTranslation()
  const pipelineError = useAppStore((s) => s.pipelineError)
  const setPipelineError = useAppStore((s) => s.setPipelineError)
  const resetRecording = useAppStore((s) => s.resetRecording)
  const result = useAppStore((s) =>
    s.lastInsertResult?.status === 'failed' ? s.polishedText || s.finalTranscript : '',
  )
  const [copyState, setCopyState] = useState<'ready' | 'copied' | 'failed'>('ready')
  const copyable = !!result && pipelineError === t('capsule.errors.dictation_output_incomplete')

  useEffect(() => {
    const timer = setTimeout(() => {
      setPipelineError(null)
      // A new hotkey press may already have started another recording.
      const currentState = useAppStore.getState().pipelineState
      if (currentState === 'idle') {
        resetRecording()
      }
    }, copyable ? (copyState === 'copied' ? 1200 : 999000) : 2500)
    return () => clearTimeout(timer)
  }, [setPipelineError, resetRecording, pipelineError, copyable, copyState])

  if (copyable) {
    return (
      <div className="flex h-9 items-center px-2 text-xs text-white">
        <button
          type="button"
          title={result}
          aria-label={copyState === 'ready' ? t('capsule.copyResult') : undefined}
          className="flex h-full min-w-0 flex-1 items-center justify-center gap-2 rounded-full hover:bg-white/10"
          onClick={() => {
            void writeText(result).then(
              () => setCopyState('copied'),
              () => setCopyState('failed'),
            )
          }}
        >
          {copyState === 'copied' ? <Check size={14} /> : <Copy size={14} />}
          <span aria-live="polite" className="truncate">
            {copyState === 'copied'
              ? t('history.copied')
              : copyState === 'failed'
                ? t('common.retry')
                : t('capsule.copyResult')}
          </span>
          {copyState === 'ready' && <span className="max-w-16 truncate opacity-70">{result}</span>}
        </button>
        <button
          type="button"
          className="grid size-8 place-items-center rounded-full hover:bg-white/10"
          aria-label={t('common.close')}
          onClick={() => setPipelineError(null)}
        >
          <X size={14} />
        </button>
      </div>
    )
  }

  return (
    <motion.div
      className="relative z-10 flex items-center gap-2 h-9 px-3"
      initial={{ opacity: 0, x: -4 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
    >
      {/* White dot */}
      <motion.div className="w-2 h-2 rounded-full bg-white/80 flex-shrink-0" />
      <p className="text-[11px] text-white truncate flex-1">
        {pipelineError || t('capsule.errors.unknown')}
      </p>
    </motion.div>
  )
}
