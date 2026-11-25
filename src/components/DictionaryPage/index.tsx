import { Button } from '@/components/ui/button'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getCorrectionRules, getDictionary } from '../../lib/tauri'
import { useAppStore } from '../../stores/appStore'
import { DictionaryPane } from '../Settings/DictionaryPane'

export function DictionaryPage() {
  const { t } = useTranslation()
  const [request, setRequest] = useState(0)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    let active = true
    const before = useAppStore.getState()
    void Promise.all([getDictionary(), getCorrectionRules()])
      .then(([words, rules]) => {
        if (!active) return
        const store = useAppStore.getState()
        if (store.dictionary === before.dictionary) store.setDictionary(words)
        if (store.correctionRules === before.correctionRules) store.setCorrectionRules(rules)
        setStatus('ready')
      })
      .catch((error) => {
        if (!active) return
        console.error(error)
        setStatus('error')
      })
    return () => {
      active = false
    }
  }, [request])

  return (
    <section
      aria-labelledby="dictionary-title"
      className="mx-auto flex max-w-[900px] flex-col gap-5 p-5 sm:p-6 lg:px-8"
    >
      <header className="border-b border-border pb-4">
        <h2 id="dictionary-title" className="text-2xl font-semibold tracking-tight">
          {t('settings.dictionary')}
        </h2>
      </header>
      <div>
        {status === 'ready' && <DictionaryPane />}
        {status === 'loading' && (
          <p role="status" className="text-[13px] text-text-secondary">
            {t('common.loading')}
          </p>
        )}
        {status === 'error' && (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={() => {
              setStatus('loading')
              setRequest((count) => count + 1)
            }}
          >
            {t('common.retry')}
          </Button>
        )}
      </div>
    </section>
  )
}
