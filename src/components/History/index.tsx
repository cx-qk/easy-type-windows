import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Search, Copy, Trash2, MoreHorizontal } from 'lucide-react'
import { useAppStore, type HistoryEntry } from '../../stores/appStore'
import {
  addCorrectionRule,
  clearHistory,
  deleteHistoryEntry,
  getCorrectionRules,
} from '../../lib/tauri'
import { toast } from '../toast-service'
import { AppContextMeta } from './AppContextMeta'
import { CreateCorrectionDialog } from './CreateCorrectionDialog'

import { RecordingTools, useUsage, UsageSummary } from './RecordingTools'

export function History() {
  const history = useAppStore((s) => s.history)
  const usage = useUsage(history)
  const setHistory = useAppStore((s) => s.setHistory)
  const setCorrectionRules = useAppStore((s) => s.setCorrectionRules)
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [copiedId, setCopiedId] = useState<number | null>(null)
  const [menuEntryId, setMenuEntryId] = useState<number | null>(null)
  const [correctionEntry, setCorrectionEntry] = useState<HistoryEntry | null>(null)
  const [confirmingClear, setConfirmingClear] = useState(false)
  const [deletingEntry, setDeletingEntry] = useState<number | null>(null)
  const [deleting, setDeleting] = useState(false)
  const menuTriggerEntryId = useRef<number | null>(null)

  const closeEntryMenu = useCallback(() => {
    setMenuEntryId(null)
    const entryId = menuTriggerEntryId.current
    window.setTimeout(() => {
      if (entryId === null) return
      document.querySelector<HTMLButtonElement>(`[data-history-menu-trigger="${entryId}"]`)?.focus()
    }, 0)
  }, [])

  useEffect(() => {
    if (menuEntryId === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      closeEntryMenu()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeEntryMenu, menuEntryId])

  const filtered = useMemo(
    () =>
      search
        ? history.filter(
            (h) =>
              h.polished_text.includes(search) ||
              h.raw_text.includes(search) ||
              h.context_label.includes(search),
          )
        : history,
    [history, search],
  )

  const handleCopy = (id: number, text: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedId(id)
        setTimeout(() => setCopiedId(null), 1500)
      })
      .catch(() => {
        toast.error(t('history.failedToCopy'))
      })
  }

  const handleClear = async () => {
    try {
      await clearHistory()
      setHistory([])
      setConfirmingClear(false)
    } catch (e) {
      console.error('Failed to clear history:', e)
      toast.error(t('history.failedToClear'))
    }
  }

  const handleDeleteEntry = async (id: number) => {
    setDeleting(true)
    try {
      await deleteHistoryEntry(id)
      setHistory(useAppStore.getState().history.filter((entry) => entry.id !== id))
      setDeletingEntry(null)
    } catch (error) {
      console.error('Failed to delete history entry:', error)
      toast.error(t('history.failedToDeleteEntry'))
    } finally {
      setDeleting(false)
    }
  }

  const handleCreateCorrection = async (pattern: string, replacement: string) => {
    try {
      await addCorrectionRule(pattern, replacement)
      setCorrectionRules(await getCorrectionRules())
      setCorrectionEntry(null)
      toast.success(t('history.correctionCreated'))
    } catch (error) {
      console.error('Failed to create correction from history:', error)
      toast.error(t('history.failedToCreateCorrection'))
      throw error
    }
  }

  const outputStatusLabel = (status: string | null) => {
    switch (status) {
      case 'partial':
        return t('history.outputStatus.partial')
      case 'failed':
        return t('history.outputStatus.partial')
      case 'fallback':
        return t('history.outputStatus.fallback')
      case 'clipboard_fallback':
        return t('history.outputStatus.clipboardFallback')
      default:
        return null
    }
  }

  // Group by date
  const grouped = useMemo(() => {
    const map = new Map<string, typeof filtered>()
    for (const entry of filtered) {
      const date = entry.created_at.split('T')[0] || entry.created_at.split(' ')[0]
      const today = new Date().toISOString().split('T')[0]
      const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0]
      const label =
        date === today ? t('history.today') : date === yesterday ? t('history.yesterday') : date
      if (!map.has(label)) map.set(label, [])
      map.get(label)!.push(entry)
    }
    return map
  }, [filtered, t])

  return (
    <div className="mx-auto flex size-full max-w-[900px] flex-col bg-background text-foreground">
      {/* Header */}
      <div className="border-b border-border bg-card px-5 py-4">
        <h2 className="text-lg font-semibold tracking-tight">{t('history.title')}</h2>
        {usage && <UsageSummary usage={usage} />}
      </div>

      {/* Search — jelly focus */}
      <div className="px-5 py-3">
        <div className="relative">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('history.searchPlaceholder')}
            className="w-full pl-8"
            style={{ transform: 'none' }}
          />
        </div>
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto px-5 pb-4">
        {filtered.length === 0 ? (
          <p className="text-center text-text-tertiary text-[13px] py-12">
            {search ? (
              t('history.noResults')
            ) : (
              <>
                {t('history.noHistory')}
                <br />
                <span className="text-[12px]">{t('history.noHistoryHint')}</span>
              </>
            )}
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {Array.from(grouped.entries()).map(([label, entries]) => (
              <div key={label} className="flex flex-col gap-2">
                <h3 className="px-1 text-xs font-medium text-muted-foreground">{label}</h3>
                <div className="divide-y divide-border rounded-xl border border-border bg-card">
                  {entries.map((entry) => (
                    <div
                      key={entry.id}
                      className="group flex items-start gap-3 px-3 py-3 hover:bg-muted/50"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-[13px] text-text-primary leading-relaxed">
                          {entry.polished_text || entry.raw_text || '未识别到文字'}
                        </p>
                        {usage?.clips.includes(entry.id) && <RecordingTools id={entry.id} />}
                        <AppContextMeta
                          iconKey={entry.context_icon_key}
                          family={entry.context_family}
                          label={entry.context_label}
                          time={entry.created_at.split('T')[1]?.slice(0, 5) || ''}
                          providerKind={entry.provider_kind}
                          browserAccessStatus={entry.browser_access_status}
                        />
                        {entry.output_status && outputStatusLabel(entry.output_status) && (
                          <p className="text-[11px] text-warning mt-1 leading-snug break-words">
                            {outputStatusLabel(entry.output_status)}
                            {entry.output_error ? ` · ${entry.output_error}` : ''}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-shrink-0 items-center">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          type="button"
                          onClick={() => handleCopy(entry.id, entry.polished_text)}
                          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                          aria-label={`Copy text: ${entry.polished_text.slice(0, 30)}`}
                        >
                          <Copy size={13} />
                        </Button>
                        <div className="relative">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            type="button"
                            onClick={() => {
                              menuTriggerEntryId.current = entry.id
                              setMenuEntryId((current) => (current === entry.id ? null : entry.id))
                            }}
                            data-history-menu-trigger={entry.id}
                            aria-label={t('history.moreActions')}
                            aria-haspopup="menu"
                            aria-expanded={menuEntryId === entry.id}
                          >
                            <MoreHorizontal size={13} />
                          </Button>
                          {menuEntryId === entry.id && (
                            <>
                              <div className="fixed inset-0 z-30" onClick={closeEntryMenu} />
                              <div
                                role="menu"
                                className="absolute right-0 top-7 z-40 min-w-40 rounded-[8px] border border-border bg-bg-primary py-1 shadow-float"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setMenuEntryId(null)
                                    setCorrectionEntry(entry)
                                  }}
                                  className="h-8 w-full bg-transparent px-3 text-left text-[12px] text-text-primary hover:bg-bg-secondary"
                                >
                                  {t('history.createCorrection')}
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setMenuEntryId(null)
                                    setConfirmingClear(false)
                                    setDeletingEntry(entry.id)
                                  }}
                                  className="h-8 w-full bg-transparent px-3 text-left text-[12px] text-error hover:bg-bg-secondary"
                                >
                                  {t('history.deleteEntry')}
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                      {copiedId === entry.id && (
                        <span className="text-[11px] text-success flex-shrink-0 self-center">
                          {t('history.copied')}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Clear button — jelly */}
      {history.length > 0 && (
        <div className="space-y-2 border-t border-border px-5 py-3">
          {(confirmingClear || deletingEntry !== null) && (
            <div className="rounded-[10px] border border-error/20 bg-error/10 px-3 py-2">
              <p className="text-[12px] leading-relaxed text-text-secondary">
                {t(deletingEntry === null ? 'history.clearConfirm' : 'history.deleteEntryConfirm')}
              </p>
              <div className="mt-2 flex justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  disabled={deleting}
                  onClick={() => {
                    setConfirmingClear(false)
                    setDeletingEntry(null)
                  }}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  type="button"
                  disabled={deleting}
                  onClick={() =>
                    deletingEntry === null
                      ? void handleClear()
                      : void handleDeleteEntry(deletingEntry)
                  }
                >
                  {t(deletingEntry === null ? 'history.confirmClear' : 'history.deleteEntry')}
                </Button>
              </div>
            </div>
          )}
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={deleting}
            onClick={() => {
              setDeletingEntry(null)
              setConfirmingClear(true)
            }}
            className="w-full"
          >
            <Trash2 size={12} />
            {t('history.clearAll')}
          </Button>
        </div>
      )}
      {correctionEntry && (
        <CreateCorrectionDialog
          entry={correctionEntry}
          onCancel={() => {
            setCorrectionEntry(null)
            const entryId = menuTriggerEntryId.current
            window.setTimeout(() => {
              if (entryId === null) return
              document
                .querySelector<HTMLButtonElement>(`[data-history-menu-trigger="${entryId}"]`)
                ?.focus()
            }, 0)
          }}
          onSave={handleCreateCorrection}
        />
      )}
    </div>
  )
}
