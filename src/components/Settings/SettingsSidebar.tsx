import { Settings, Mic, Sparkles, Info, LayoutGrid } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

const PANES = [
  { id: 'general', labelKey: 'settings.general', icon: Settings },
  { id: 'stt', labelKey: 'settings.speechRecognition', icon: Mic },
  { id: 'llm', labelKey: 'settings.aiPolish', icon: Sparkles },
  { id: 'scenes', labelKey: 'settings.scenes', icon: LayoutGrid },
  { id: 'about', labelKey: 'settings.about', icon: Info },
] as const

export type PaneId = (typeof PANES)[number]['id']

interface Props {
  activePane: PaneId
  onSelect: (id: PaneId) => void
  dictationOnly?: boolean
}

export function SettingsSidebar({ activePane, onSelect, dictationOnly }: Props) {
  const { t } = useTranslation()

  return (
    <div className="flex h-full w-[138px] shrink-0 flex-col gap-1 border-r border-border bg-background px-2.5 py-4 min-[900px]:w-[170px]">
      <h2 className="px-2.5 pb-2 text-sm font-semibold">{t('settings.title')}</h2>
      {PANES.filter((pane) => !dictationOnly || (pane.id !== 'llm' && pane.id !== 'scenes')).map(
        (pane) => {
          const Icon = pane.icon
          const isActive = activePane === pane.id
          return (
            <Button
              key={pane.id}
              type="button"
              variant={isActive ? 'secondary' : 'ghost'}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelect(pane.id)}
              className="w-full justify-start"
            >
              <Icon data-icon="inline-start" aria-hidden="true" />
              <span className="truncate">{t(pane.labelKey)}</span>
            </Button>
          )
        },
      )}
    </div>
  )
}
