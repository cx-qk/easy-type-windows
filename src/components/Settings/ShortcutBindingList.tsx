import { Button } from '@/components/ui/button'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MoreHorizontal, Plus, X } from 'lucide-react'
import {
  bindingFromHotkey,
  hotkeyFromBinding,
  isMacPlatform,
  isWindowsPlatform,
} from '../../stores/appStore'
import type { HotkeyRole } from '../../lib/tauri'
import type { ShortcutBinding } from '../../stores/appStore'
import { pauseHotkey, resumeHotkey } from '../../lib/tauri'

const STANDALONE_KEYS = new Set([
  'Space',
  'Tab',
  'Enter',
  'Backspace',
  'Escape',
  'Delete',
  'Insert',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Up',
  'Down',
  'Left',
  'Right',
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
])

const MAX_BINDINGS = 3

interface HotkeyRecorderProps {
  value: string
  onSaved: (hotkey: string) => void
  validateHotkey?: (hotkey: string) => string | null
  specialOptions?: Array<{ value: string; label: string }>
  disabled?: boolean
  autoStart?: boolean
  onCancel?: () => void
}

export function HotkeyRecorder({
  value,
  onSaved,
  validateHotkey,
  specialOptions,
  disabled = false,
  autoStart = false,
  onCancel,
}: HotkeyRecorderProps) {
  const { t } = useTranslation()
  const isMac = isMacPlatform()
  const [recording, setRecording] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [modifierHint, setModifierHint] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const autoConfirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoStarted = useRef(false)
  const recordingRef = useRef(false)

  const clearTimer = useCallback(() => {
    if (!autoConfirmTimer.current) return
    clearTimeout(autoConfirmTimer.current)
    autoConfirmTimer.current = null
  }, [])

  const confirmHotkey = useCallback(
    (hotkey: string) => {
      clearTimer()
      recordingRef.current = false
      setRecording(false)
      setModifierHint(null)
      setPending(null)
      const validationError = validateHotkey?.(hotkey)
      if (validationError) {
        setError(validationError)
        resumeHotkey().catch((resumeError) => setError(String(resumeError)))
        return
      }
      setError(null)
      onSaved(hotkey)
      resumeHotkey().catch((resumeError) => setError(String(resumeError)))
    },
    [clearTimer, onSaved, validateHotkey],
  )

  const cancelRecording = useCallback(() => {
    clearTimer()
    recordingRef.current = false
    setRecording(false)
    setPending(null)
    setModifierHint(null)
    setError(null)
    resumeHotkey().catch(() => {})
    onCancel?.()
  }, [clearTimer, onCancel])

  const startRecording = useCallback(() => {
    if (disabled) return
    pauseHotkey().catch(() => {})
    recordingRef.current = true
    setRecording(true)
    setPending(null)
    setModifierHint(null)
    setError(null)
  }, [disabled])

  useEffect(() => {
    return () => {
      if (!recordingRef.current) return
      recordingRef.current = false
      resumeHotkey().catch(() => {})
    }
  }, [])

  useEffect(() => {
    if (!autoStart || autoStarted.current) return
    autoStarted.current = true
    startRecording()
  }, [autoStart, startRecording])

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()

      if (
        isWindowsPlatform() &&
        event.code === 'AltRight' &&
        !event.shiftKey &&
        !event.metaKey &&
        (!event.ctrlKey || event.getModifierState('AltGraph'))
      ) {
        confirmHotkey('RightAlt')
        return
      }

      const parts: string[] = []
      if (isMac && event.metaKey) parts.push('Command')
      if (event.ctrlKey) parts.push('Ctrl')
      if (event.altKey) parts.push(isMac ? 'Option' : 'Alt')
      if (event.shiftKey) parts.push('Shift')
      if (!isMac && event.metaKey) parts.push('Meta')

      if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) {
        setModifierHint(parts.length > 0 ? `${parts.join('+')}+...` : null)
        return
      }

      setModifierHint(null)
      const keyMap: Record<string, string> = {
        ' ': 'Space',
        Tab: 'Tab',
        Enter: 'Enter',
        Backspace: 'Backspace',
        Escape: 'Escape',
        Delete: 'Delete',
        Insert: 'Insert',
        Home: 'Home',
        End: 'End',
        PageUp: 'PageUp',
        PageDown: 'PageDown',
        ArrowUp: 'Up',
        ArrowDown: 'Down',
        ArrowLeft: 'Left',
        ArrowRight: 'Right',
        '。': '.',
        '?': '/',
      }
      let keyName = keyMap[event.key] || event.key
      if (keyName.length === 1) keyName = keyName.toUpperCase()
      if (parts.length === 0 && !STANDALONE_KEYS.has(keyName)) return

      parts.push(keyName)
      const combo = parts.join('+')
      setPending(combo)
      if (autoConfirmTimer.current) clearTimeout(autoConfirmTimer.current)
      autoConfirmTimer.current = setTimeout(() => confirmHotkey(combo), 1500)
    },
    [confirmHotkey, isMac],
  )

  useEffect(() => {
    if (!recording) return
    const clearModifierHint = () => setModifierHint(null)
    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('keyup', clearModifierHint, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('keyup', clearModifierHint, true)
      clearTimer()
    }
  }, [clearTimer, handleKeyDown, recording])

  const handleClick = () => {
    if (disabled) return
    if (recording && pending) {
      confirmHotkey(pending)
    } else if (recording) {
      cancelRecording()
    } else {
      startRecording()
    }
  }

  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          onClick={handleClick}
          disabled={disabled}
          className={`h-9 min-w-0 flex-1 rounded-[8px] border px-3 text-left font-mono text-[12px] transition-colors disabled:opacity-40 ${
            recording
              ? 'border-text-secondary bg-bg-tertiary text-text-primary ring-2 ring-text-secondary/20'
              : 'border-transparent bg-bg-secondary text-text-primary hover:border-border'
          }`}
        >
          {recording ? pending || modifierHint || t('settings.pressKeyCombination') : value}
        </button>
        {recording && onCancel && (
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            onClick={cancelRecording}
            aria-label={t('common.cancel')}
            title={t('common.cancel')}
          >
            <X size={14} />
          </Button>
        )}
      </div>
      {recording && pending && (
        <p className="mt-1 text-[11px] text-text-tertiary">{t('settings.clickToConfirm')}</p>
      )}
      {recording && specialOptions && specialOptions.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {specialOptions.map((option) => (
            <Button
              variant="outline"
              size="sm"
              key={option.value}
              type="button"
              onClick={() => confirmHotkey(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      )}
      {error && <p className="mt-1 text-[11px] text-error">{error}</p>}
    </div>
  )
}

interface ShortcutBindingListProps {
  role: Extract<HotkeyRole, 'dictation' | 'ask' | 'translate'>
  label: string
  bindings: ShortcutBinding[]
  otherBindings: ShortcutBinding[]
  required: boolean
  specialOptions: Array<{ value: string; label: string }>
  onChange: (bindings: ShortcutBinding[]) => void
  disabled?: boolean
  trailingAction?: React.ReactNode
}

function bindingIdentity(binding: ShortcutBinding) {
  const semanticModifiers = binding.modifiers.map((modifier) => {
    if (modifier === 'Option') return 'Alt'
    if (modifier === 'Command') return 'Super'
    return modifier
  })
  return [...semanticModifiers, binding.primary].join('+')
}

export function ShortcutBindingList({
  role,
  label,
  bindings,
  otherBindings,
  required,
  specialOptions,
  onChange,
  disabled = false,
  trailingAction,
}: ShortcutBindingListProps) {
  const { t } = useTranslation()
  const [adding, setAdding] = useState(false)
  const [menuIndex, setMenuIndex] = useState<number | null>(null)
  const menuButtonRefs = useRef<Array<HTMLButtonElement | null>>([])
  const atLimit = bindings.length >= MAX_BINDINGS

  useEffect(() => {
    if (atLimit) setAdding(false)
  }, [atLimit])

  const closeMenu = useCallback((restoreFocus = false) => {
    setMenuIndex((current) => {
      if (restoreFocus && current !== null) {
        requestAnimationFrame(() => menuButtonRefs.current[current]?.focus())
      }
      return null
    })
  }, [])

  useEffect(() => {
    if (menuIndex === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      closeMenu(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeMenu, menuIndex])

  const validate = (hotkey: string, editingIndex: number | null) => {
    const candidate = bindingFromHotkey(hotkey)
    if (!candidate) return t('settings.hotkeyInvalid')
    const identity = bindingIdentity(candidate)
    const ownConflicts = bindings.some(
      (binding, index) => index !== editingIndex && bindingIdentity(binding) === identity,
    )
    const externalConflict = otherBindings.some((binding) => bindingIdentity(binding) === identity)
    return ownConflicts || externalConflict ? t('settings.hotkeyConflict') : null
  }

  const saveAt = (index: number, hotkey: string) => {
    const binding = bindingFromHotkey(hotkey)
    if (!binding) return
    onChange(bindings.map((current, currentIndex) => (currentIndex === index ? binding : current)))
  }

  const makePrimary = (index: number) => {
    if (index <= 0 || index >= bindings.length) return
    onChange([bindings[index], ...bindings.filter((_, currentIndex) => currentIndex !== index)])
  }

  return (
    <div data-hotkey-role={role}>
      <div className="mb-1.5 flex min-h-7 items-center gap-2">
        <p className="min-w-0 flex-1 text-[12px] font-medium text-text-secondary">{label}</p>
        {trailingAction}
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          aria-label={t('settings.shortcutAdd')}
          title={t('settings.shortcutAdd')}
          disabled={disabled || atLimit || adding}
          onClick={() => setAdding(true)}
        >
          <Plus size={14} />
        </Button>
      </div>

      <div className="space-y-1.5">
        {bindings.map((binding, index) => (
          <div
            key={`${bindingIdentity(binding)}-${index}`}
            className="flex min-w-0 items-start gap-1"
          >
            <div className="min-w-0 flex-1">
              <HotkeyRecorder
                value={hotkeyFromBinding(binding)}
                disabled={disabled}
                specialOptions={specialOptions}
                validateHotkey={(hotkey) => validate(hotkey, index)}
                onSaved={(hotkey) => saveAt(index, hotkey)}
              />
              {bindings.length > 1 && index === 0 && (
                <p className="mt-0.5 text-[10px] text-text-tertiary">
                  {t('settings.shortcutPrimary')}
                </p>
              )}
            </div>
            {(bindings.length > 1 || !required) && (
              <div className="relative flex-none">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  ref={(element) => {
                    menuButtonRefs.current[index] = element
                  }}
                  type="button"
                  aria-label={t('settings.shortcutManage')}
                  title={t('settings.shortcutManage')}
                  aria-expanded={menuIndex === index}
                  onClick={() => setMenuIndex((current) => (current === index ? null : index))}
                  disabled={disabled}
                >
                  <MoreHorizontal size={14} />
                </Button>
                {menuIndex === index && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => closeMenu(true)} />
                    <div className="absolute right-0 top-9 z-40 min-w-[150px] rounded-[8px] border border-border bg-bg-primary py-1 shadow-float">
                      {index > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          type="button"
                          onClick={() => {
                            closeMenu()
                            makePrimary(index)
                          }}
                          className="w-full justify-start"
                        >
                          {t('settings.shortcutMakePrimary')}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        type="button"
                        onClick={() => {
                          closeMenu()
                          onChange(bindings.filter((_, currentIndex) => currentIndex !== index))
                        }}
                        className="w-full justify-start"
                      >
                        {t('settings.shortcutRemove')}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        ))}

        {adding && !atLimit && (
          <HotkeyRecorder
            value=""
            disabled={disabled}
            autoStart
            onCancel={() => setAdding(false)}
            specialOptions={specialOptions}
            validateHotkey={(hotkey) => validate(hotkey, null)}
            onSaved={(hotkey) => {
              const binding = bindingFromHotkey(hotkey)
              if (!binding) return
              setAdding(false)
              onChange([...bindings, binding])
            }}
          />
        )}
      </div>

      {atLimit && (
        <p className="mt-1 text-[10px] text-text-tertiary">{t('settings.shortcutMax')}</p>
      )}
    </div>
  )
}
