import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from './i18n'
import { useTauriEvents } from './hooks/useTauriEvents'
import { useTheme } from './hooks/useTheme'
import { useSpeechCapture } from './hooks/useSpeechCapture'
import { useAppStore } from './stores/appStore'
import { useRoute, type Route } from './lib/router'
import { microphoneStorageKey, previouslySelectedMicrophone } from './lib/microphone'
import {
  getConfig,
  updateConfig,
  waitForDesktopReady,
  getHistory,
  getPlatformCapabilities,
  getHotkeyRegistrationError,
  checkAccessibilityPermission,
} from './lib/tauri'
import { Capsule } from './components/Capsule'
import { MainLayout } from './components/MainLayout'
import { HomePage } from './components/HomePage'
import { ToastContainer } from './components/Toast'

const AskPanel = lazy(() =>
  import('./components/AskPanel').then(({ AskPanel }) => ({ default: AskPanel })),
)
const mainPages: Partial<Record<Route, React.ComponentType>> = {
  settings: lazy(() =>
    import('./components/Settings').then(({ Settings }) => ({ default: Settings })),
  ),
  history: lazy(() => import('./components/History').then(({ History }) => ({ default: History }))),
  dictionary: lazy(() =>
    import('./components/DictionaryPage').then(({ DictionaryPage }) => ({
      default: DictionaryPage,
    })),
  ),
}

function LoadingPage() {
  const { t } = useTranslation()
  return (
    <p role="status" className="p-6 text-[13px] text-text-secondary">
      {t('common.loading')}
    </p>
  )
}

function CapsuleApp() {
  useTauriEvents()
  useTheme()
  useEffect(() => {
    waitForDesktopReady()
      .then(() => getConfig())
      .then((config) => {
        useAppStore.getState().setConfig(config)
        void i18n.changeLanguage(config.ui_language)
      })
      .catch(console.error)
  }, [])
  return <Capsule />
}
function AskApp() {
  useTheme()
  useEffect(() => {
    waitForDesktopReady()
      .then(() => getConfig())
      .then((config) => {
        useAppStore.getState().setConfig(config)
        void i18n.changeLanguage(config.ui_language)
      })
      .catch(console.error)
  }, [])
  return (
    <Suspense fallback={<LoadingPage />}>
      <AskPanel />
      <ToastContainer />
    </Suspense>
  )
}
function MainApp() {
  useSpeechCapture()
  useTauriEvents()
  useTheme()
  const { route } = useRoute()
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [historyLoading, setHistoryLoading] = useState(true)
  useEffect(() => {
    let active = true
    const ready = waitForDesktopReady()
    void ready
      .then(() => (active ? Promise.all([getConfig(), getPlatformCapabilities()]) : null))
      .then(async (initial) => {
        if (!active || !initial) return
        const [config, platform] = initial
        const legacyMic = config.microphone_device == null ? previouslySelectedMicrophone() : null
        if (legacyMic) {
          try {
            await updateConfig({ ...config, microphone_device: legacyMic })
            config.microphone_device = legacyMic
            localStorage.removeItem(microphoneStorageKey)
          } catch (error) {
            console.error('Could not save the existing microphone preference', error)
          }
        }
        if (!active) return
        const store = useAppStore.getState()
        store.setConfig(config)
        store.setSavedConfig(config)
        store.setPlatformCapabilities(platform)
        store.setOnboardingCompleted(true)
        await i18n.changeLanguage(config.ui_language)
        if (platform.os === 'macos')
          void checkAccessibilityPermission()
            .then(store.setAccessibilityTrusted)
            .catch(console.error)
        if (active) setStatus('ready')
      })
      .catch((error) => {
        console.error(error)
        if (active) setStatus('error')
      })
    void ready
      .then(async () => {
        if (!active) return
        const before = useAppStore.getState().history
        try {
          const history = await getHistory(200, 0)
          const store = useAppStore.getState()
          if (active && store.history === before) store.setHistory(history)
        } catch (error) {
          console.error(error)
        } finally {
          if (active) setHistoryLoading(false)
        }
      })
      .catch(console.error)
    void ready
      .then(async () => {
        if (!active) return
        const before = useAppStore.getState().hotkeyRegistrationError
        const error = await getHotkeyRegistrationError()
        const store = useAppStore.getState()
        if (active && store.hotkeyRegistrationError === before)
          store.setHotkeyRegistrationError(error)
      })
      .catch(console.error)
    return () => {
      active = false
    }
  }, [])
  if (status === 'loading')
    return (
      <div className="h-screen grid place-items-center text-text-secondary">
        正在打开 Easy Type…
      </div>
    )
  if (status === 'error')
    return (
      <div className="h-screen flex flex-col items-center justify-center gap-4">
        <p>无法读取本地数据</p>
        <button
          className="px-4 py-2 rounded-lg bg-primary text-white"
          onClick={() => window.location.reload()}
        >
          重新打开
        </button>
      </div>
    )
  const Page = mainPages[route] ?? HomePage
  return (
    <MainLayout>
      <Suspense fallback={<LoadingPage />}>
        {route === 'history' && historyLoading ? <LoadingPage /> : <Page />}
      </Suspense>
      <ToastContainer />
    </MainLayout>
  )
}
export default function App() {
  if (window.location.hash === '#capsule') return <CapsuleApp />
  if (window.location.hash === '#ask') return <AskApp />
  return <MainApp />
}
