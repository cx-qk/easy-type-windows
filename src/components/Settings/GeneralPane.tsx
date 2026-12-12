import { TARGET_LANGUAGES } from '../../lib/constants'
import { Button } from '@/components/ui/button'
import { useState, useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, MessageCircle } from 'lucide-react'
import { isMacPlatform, isWindowsPlatform, useAppStore } from '../../stores/appStore'
import type { HotkeyMode, OutputMode, ShortcutBinding } from '../../stores/appStore'
import {
  getPlatformCapabilities,
  getHotkeyStatus,
  resumeHotkey,
  startAskFlow,
} from '../../lib/tauri'
import type { HotkeyStatus } from '../../lib/tauri'
import { SegmentedControl } from './shared/SegmentedControl'
import { Toggle } from './shared/Toggle'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ShortcutBindingList } from './ShortcutBindingList'

const MAC_ACCESSIBILITY_HOTKEY_ERROR = 'Accessibility permission may be denied'

export function GeneralPane() {
  const config = useAppStore((s) => s.config)
  const updateConfig = useAppStore((s) => s.updateConfig)
  const platformCapabilities = useAppStore((s) => s.platformCapabilities)
  const setPlatformCapabilities = useAppStore((s) => s.setPlatformCapabilities)
  const hotkeyRegistrationError = useAppStore((s) => s.hotkeyRegistrationError)
  const setHotkeyRegistrationError = useAppStore((s) => s.setHotkeyRegistrationError)
  const accessibilityTrusted = useAppStore((s) => s.accessibilityTrusted)
  const { t } = useTranslation()
  const isMac = isMacPlatform()
  const [hotkeyStatus, setHotkeyStatus] = useState<HotkeyStatus | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const accessibilityRecoveryAttemptedRef = useRef(false)

  useEffect(() => {
    if (platformCapabilities) return
    getPlatformCapabilities()
      .then(setPlatformCapabilities)
      .catch((err) => {
        console.error('Failed to load platform capabilities:', err)
      })
  }, [platformCapabilities, setPlatformCapabilities])

  useEffect(() => {
    let cancelled = false
    getHotkeyStatus()
      .then((status) => {
        if (!cancelled) {
          setHotkeyStatus(status)
          setHotkeyRegistrationError(status.registration_error)
        }
      })
      .catch((err) => {
        console.error('Failed to load hotkey status:', err)
      })
    return () => {
      cancelled = true
    }
  }, [config.hotkeys, hotkeyRegistrationError, setHotkeyRegistrationError])

  useEffect(() => {
    if (
      !isMac ||
      !accessibilityTrusted ||
      !hotkeyRegistrationError?.includes(MAC_ACCESSIBILITY_HOTKEY_ERROR)
    ) {
      if (!hotkeyRegistrationError) {
        accessibilityRecoveryAttemptedRef.current = false
      }
      return
    }
    if (accessibilityRecoveryAttemptedRef.current) return
    accessibilityRecoveryAttemptedRef.current = true

    resumeHotkey()
      .then(() => {
        setHotkeyRegistrationError(null)
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err)
        setHotkeyRegistrationError(message)
      })
  }, [accessibilityTrusted, hotkeyRegistrationError, isMac, setHotkeyRegistrationError])

  const handleOpenAsk = useCallback(() => {
    startAskFlow().catch((err) => {
      console.error('Failed to start Ask flow:', err)
    })
  }, [])

  const hotkeyStatusMessage = hotkeyStatus?.conflict
    ? t('settings.hotkeyConflict')
    : hotkeyStatus && (!hotkeyStatus.dictation.valid || !hotkeyStatus.ask.valid)
      ? t('settings.hotkeyInvalid')
      : null
  const registrationErrorCoveredByAccessibilityBanner = Boolean(
    isMac &&
    !accessibilityTrusted &&
    hotkeyRegistrationError?.includes('Accessibility permission may be denied'),
  )
  const dictationSpecialOptions = isMac
    ? [{ value: 'Fn', label: 'Fn' }]
    : isWindowsPlatform()
      ? [{ value: 'RightAlt', label: 'Right Alt' }]
      : []
  const askSpecialOptions = isMac ? [{ value: 'Fn+Space', label: 'Fn + Space' }] : isWindowsPlatform() ? [{ value: 'RightAlt+Space', label: 'Right Alt + Space' }] : []
  const translateSpecialOptions = isMac ? [{ value: 'Fn+LeftShift', label: 'Fn + Left Shift' }] : isWindowsPlatform() ? [{ value: 'RightAlt+RightShift', label: 'Right Alt + Right Shift' }] : []
  const dictationBindings = config.hotkeys.dictationBindings?.length
    ? config.hotkeys.dictationBindings
    : [config.hotkeys.dictation]
  const askBindings = config.hotkeys.askBindings ?? (config.hotkeys.ask ? [config.hotkeys.ask] : [])
  const translateBindings =
    config.hotkeys.translateBindings ?? (config.hotkeys.translate ? [config.hotkeys.translate] : [])
  const secondaryBindings = [
    config.hotkeys.editSelection,
    config.hotkeys.switchScene,
    config.hotkeys.openApp,
  ].filter((binding): binding is ShortcutBinding => Boolean(binding))
  const windows = platformCapabilities?.os === 'windows'
  const otherBindingsFor = (role: 'dictation' | 'ask' | 'translate') =>
    [
          ...(role === 'dictation' ? [] : dictationBindings),
          ...(role === 'ask' ? [] : askBindings),
          ...(role === 'translate' ? [] : translateBindings),
          ...secondaryBindings,
        ]
  const updateCoreBindings = (
    role: 'dictation' | 'ask' | 'translate',
    bindings: ShortcutBinding[],
  ) => {
    const nextHotkeys = { ...config.hotkeys }
    if (role === 'dictation') {
      if (bindings.length === 0) return
      nextHotkeys.dictationBindings = bindings
      nextHotkeys.dictation = bindings[0]
    } else if (role === 'ask') {
      nextHotkeys.askBindings = bindings
      nextHotkeys.ask = bindings[0] ?? null
    } else {
      nextHotkeys.translateBindings = bindings
      nextHotkeys.translate = bindings[0] ?? null
    }
    updateConfig({ hotkeys: nextHotkeys })
  }

  return (
    <div className="flex flex-col gap-5">
      <Section title={t('settings.hotkey')}>
        <div className="space-y-3">
          <ShortcutBindingList
            role="dictation"
            label={t('settings.dictationHotkey')}
            bindings={dictationBindings}
            otherBindings={otherBindingsFor('dictation')}
            required
            specialOptions={dictationSpecialOptions}
            onChange={(bindings) => updateCoreBindings('dictation', bindings)}
          />
          { (
            <ShortcutBindingList
              role="ask"
              label={t('settings.askHotkey')}
              bindings={askBindings}
              otherBindings={otherBindingsFor('ask')}
              required={false}
              specialOptions={askSpecialOptions}
              onChange={(bindings) => updateCoreBindings('ask', bindings)}
              trailingAction={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  type="button"
                  aria-label={t('settings.tryAsk')}
                  title={t('settings.tryAsk')}
                  onClick={handleOpenAsk}
                >
                  <MessageCircle size={13} />
                </Button>
              }
            />
          )}
          { (
            <ShortcutBindingList
              role="translate"
              label={t('settings.translateHotkey')}
              bindings={translateBindings}
              otherBindings={otherBindingsFor('translate')}
              required={false}
              specialOptions={translateSpecialOptions}
              onChange={(bindings) => updateCoreBindings('translate', bindings)}
            />
          )}
        </div>
        {platformCapabilities && !platformCapabilities.globalHotkeyReliable && (
          <p className="mt-2 rounded-[8px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] leading-relaxed text-text-secondary">
            {t('settings.waylandHotkeyLimited')}
          </p>
        )}
        {hotkeyRegistrationError && !registrationErrorCoveredByAccessibilityBanner && (
          <p className="mt-2 rounded-[8px] border border-error/30 bg-error/10 px-3 py-2 text-[12px] leading-relaxed text-error">
            {t('settings.hotkeyRegistrationFailed')}
          </p>
        )}
        {hotkeyStatusMessage && (
          <p className="mt-2 rounded-[8px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] leading-relaxed text-text-secondary">
            {hotkeyStatusMessage}
          </p>
        )}
      </Section>

      {windows && (
        <Section title="录音与语音指令">
          <div className="space-y-4">
            <Toggle checked={config.recording_sounds} onChange={(recording_sounds) => updateConfig({ recording_sounds })} label="开始和结束录音时播放提示音" />
            <Toggle checked={config.mute_background} onChange={(mute_background) => updateConfig({ mute_background })} label="录音时暂时静音其他正在播放的应用" />
            <label className="flex items-center justify-between gap-3 text-sm">
              语音翻译目标语言
              <select className="rounded-md border bg-background px-3 py-1.5" value={config.translation.active_target}
                onChange={(event) => updateConfig({translation: { active_target: event.target.value, targets: [...new Set([event.target.value, ...config.translation.targets])].slice(0, 5) }})}>
                {TARGET_LANGUAGES.map(({value, label}) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <p className="text-xs leading-relaxed text-muted-foreground">左 Ctrl + 右 Shift + V 粘贴本次启动后的上一次听写结果。语音提问和翻译使用「AI 润色」中配置的模型。提问时如有选中文字，会一并发给模型。说“把选中内容改得更简洁”可直接改写选区。</p>
            <Toggle checked={config.history_enabled && config.retain_audio} onChange={(retain_audio) => updateConfig({ retain_audio, ...(retain_audio && { history_enabled: true }) })} label="随历史记录在本机保存录音" />
            <p className="text-xs leading-relaxed text-muted-foreground">开启后可回放、下载和重新识别新录音。每分钟约 1.9 MB，删除历史会一并删除对应录音。关闭后已有录音仍保留。</p>
          </div>
        </Section>
      )}

      <Section title={t('settings.dictationMode')}>
        <SegmentedControl
          options={[
            { value: 'hold', label: t('settings.holdToTalk') },
            { value: 'toggle', label: t('settings.toggleOnOff') },
          ]}
          value={config.hotkey_mode}
          onChange={(v) => updateConfig({ hotkey_mode: v as HotkeyMode })}
        />
      </Section>

      {!windows && (
        <Section title={t('settings.outputMode')}>
          <SegmentedControl
            options={[
              { value: 'keyboard', label: t('settings.keyboardSimulation') },
              { value: 'clipboard', label: t('settings.clipboardPaste') },
            ]}
            value={config.output_mode}
            onChange={(v) => {
              const outputMode = v as OutputMode
              updateConfig({
                output_mode: outputMode,
                insertion_strategy: outputMode === 'clipboard' ? 'clipboardPaste' : 'auto',
              })
            }}
          />
          {config.output_mode === 'clipboard' &&
            platformCapabilities &&
            !platformCapabilities.clipboardAutoPasteReliable && (
              <p className="mt-2 rounded-[8px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] leading-relaxed text-text-secondary">
                {t('settings.waylandClipboardCopyOnly')}
              </p>
            )}
        </Section>
      )}

      <div>
        <Button
          variant="outline"
          size="sm"
          type="button"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((open) => !open)}
          className="w-full"
        >
          <span>{t('settings.advancedGeneral')}</span>
          <ChevronDown
            size={14}
            className={`text-text-tertiary transition-transform ${advancedOpen ? 'rotate-180' : ''}`}
          />
        </Button>

        {advancedOpen && (
          <div className="mt-4 space-y-3">
            <Toggle
              checked={config.auto_start}
              onChange={(checked) => updateConfig({ auto_start: checked })}
              label={t('settings.launchAtStartup')}
            />
            <Toggle
              checked={config.start_minimized}
              onChange={(checked) => updateConfig({ start_minimized: checked })}
              label={t('settings.startMinimized')}
            />
            <Toggle
              checked={config.history_enabled}
              onChange={(checked) => updateConfig({ history_enabled: checked })}
              label={t('settings.saveHistory')}
            />
            <Toggle
              checked={config.capsule_auto_hide}
              onChange={(checked) => updateConfig({ capsule_auto_hide: checked })}
              label={t('settings.hideCapsuleWhenIdle')}
            />
          </div>
        )}
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h3>{title}</h3>
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}
