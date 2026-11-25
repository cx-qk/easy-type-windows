import { Button } from '@/components/ui/button'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { abortRecording } from '../../lib/tauri'
import { Waveform } from './Waveform'
import { DurationTimer } from './DurationTimer'
import { TranslateTargetChip } from './TranslateTargetChip'
import { useLayoutEffect, useRef } from 'react'
import { isWindowsPlatform, useAppStore } from '../../stores/appStore'

export function CapsuleRecording({
  preparing = false,
  showPreparationLabel = false,
}: {
  preparing?: boolean
  showPreparationLabel?: boolean
}) {
  const { t } = useTranslation()
  const preview = useAppStore((s) => s.dictationPreview)
  const line = useRef<HTMLDivElement>(null)
  const windows = isWindowsPlatform()
  useLayoutEffect(() => {
    if (line.current) line.current.scrollLeft = line.current.scrollWidth
  }, [preview])

  const handleCancel = async (e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      await abortRecording()
    } catch (err) {
      console.error('Failed to abort recording:', err)
    }
  }

  const stopPointerPropagation = (e: React.PointerEvent) => {
    e.stopPropagation()
  }

  return (
    <div className="relative z-10">
      {!preparing && Boolean(preview?.stable || preview?.current) && (
        <div
          ref={line}
          className="mx-4 pt-3 whitespace-nowrap overflow-hidden text-sm leading-[18px]"
        >
          <span className="opacity-75">{preview?.stable}</span>
          {preview?.stable &&
            /[A-Za-z0-9_]$/.test(preview.stable) &&
            /^[A-Za-z0-9_]/.test(preview.current) &&
            ' '}
          <span>{preview?.current}</span>
        </div>
      )}
      <div className="flex items-center gap-2 h-9 px-3">
        <span
          className={`w-2 h-2 rounded-full flex-shrink-0 ${preparing ? 'bg-white/35' : 'bg-white/80'}`}
        />
        <Waveform active={!preparing} />
        {!preparing && !windows && <TranslateTargetChip />}
        <div className="flex-1" />
        {preparing ? (
          <span
            role="status"
            aria-label={t('capsule.preparing')}
            className="truncate text-[11px] text-white/80"
          >
            {showPreparationLabel ? t('capsule.preparing') : null}
          </span>
        ) : (
          <DurationTimer />
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onPointerDown={stopPointerPropagation}
          onPointerUp={stopPointerPropagation}
          onClick={handleCancel}
          aria-label={t('capsule.cancelRecording')}
          className="rounded-full"
        >
          <X aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}
