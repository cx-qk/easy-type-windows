import { Home, Settings, History, AudioLines, BookOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useRoute, type Route } from '../../lib/router'
import { AccessibilityBanner } from './AccessibilityBanner'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'

const items: { id: Route; labelKey: string; icon: typeof Home }[] = [
  { id: 'home', labelKey: 'nav.home', icon: Home },
  { id: 'history', labelKey: 'nav.history', icon: History },
  { id: 'dictionary', labelKey: 'settings.dictionary', icon: BookOpen },
]
export function MainLayout({ children }: { children: React.ReactNode }) {
  const { route, navigate } = useRoute(),
    { t } = useTranslation()
  return (
    <div className="flex size-full bg-background text-foreground">
      <aside className="flex w-[156px] shrink-0 flex-col gap-3 border-r border-border bg-sidebar p-3 min-[860px]:w-[176px]">
        <div className="flex items-center gap-2.5 px-1.5 py-2" data-tauri-drag-region>
          <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
            <AudioLines className="size-[18px]" aria-hidden="true" />
          </div>
          <h1 className="text-sm font-semibold tracking-tight">Easy Type</h1>
        </div>
        <Separator />
        <nav className="flex flex-1 flex-col gap-1" aria-label={t('nav.mainNavigation')}>
          {items.map(({ id, labelKey, icon: Icon }) => (
            <Button
              key={id}
              type="button"
              variant={route === id ? 'secondary' : 'ghost'}
              size="lg"
              onClick={() => navigate(id)}
              aria-current={route === id ? 'page' : undefined}
              className="w-full justify-start"
            >
              <Icon data-icon="inline-start" aria-hidden="true" />
              {t(labelKey)}
            </Button>
          ))}
          <Button
            type="button"
            variant={route === 'settings' ? 'secondary' : 'ghost'}
            size="lg"
            onClick={() => navigate('settings')}
            aria-current={route === 'settings' ? 'page' : undefined}
            className="mt-auto w-full justify-start"
          >
            <Settings data-icon="inline-start" aria-hidden="true" />
            {t('nav.settings')}
          </Button>
        </nav>
      </aside>
      <main className="flex-1 min-w-0 flex flex-col">
        <AccessibilityBanner />
        <div className="flex-1 overflow-y-auto">{children}</div>
      </main>
    </div>
  )
}
