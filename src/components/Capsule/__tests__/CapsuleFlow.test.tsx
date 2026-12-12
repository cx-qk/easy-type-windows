import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { useAppStore } from '../../../stores/appStore'
import { setActiveTranslationTarget, stopAskFlow } from '../../../lib/tauri'
import { Capsule } from '../index'

vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({ writeText: vi.fn() }))

vi.mock('framer-motion', () => {
  const components = new Map<string, React.ComponentType<React.HTMLAttributes<HTMLElement>>>()
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    motion: new Proxy({}, {
      get: (_target, tag: string) => {
        if (!components.has(tag)) {
          components.set(tag, ({ children, ...props }) => React.createElement(tag, props, children))
        }
        return components.get(tag)
      },
    }),
    useReducedMotion: () => true,
  }
})

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('../../../hooks/useCapsuleResize', () => ({
  useCapsuleResize: () => ({ width: 200, height: 36 }),
}))

vi.mock('../../../lib/tauri', () => ({
  abortAskDictation: vi.fn().mockResolvedValue(undefined),
  abortRecording: vi.fn().mockResolvedValue(undefined),
  setActiveTranslationTarget: vi.fn().mockResolvedValue({
    targets: ['en', 'ja'],
    active_target: 'ja',
  }),
  setCapsuleAutoHide: vi.fn().mockResolvedValue(undefined),
  stopAskFlow: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ startDragging: vi.fn().mockResolvedValue(undefined) }),
}))

function pointer(element: Element, type: string, x = 0, y = 0) {
  // React derives onPointerLeave from the browser's pointerout event.
  const event = new Event(type === 'pointerleave' ? 'pointerout' : type, { bubbles: true })
  Object.defineProperties(event, {
    button: { value: 0 },
    clientX: { value: x },
    clientY: { value: y },
  })
  fireEvent(element, event)
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useAppStore.setState(useAppStore.getInitialState())
})

describe('Capsule flow states', () => {
  beforeEach(() => {
    useAppStore.setState({
      pipelineState: 'idle',
      pipelineError: null,
      contextMenuOpen: false,
      contextMenuReady: false,
      translationTargetMenuOpen: false,
      activeVoiceMode: null,
      partialTranscript: '',
    })
  })

  it('offers the final text for explicit copy when the current input cannot receive it', async () => {
    useAppStore.setState({
      pipelineError: 'capsule.errors.dictation_output_incomplete',
      lastInsertResult: {
        status: 'failed', strategyUsed: 'clipboardPaste', charsInserted: 0, charsCopied: 0,
        warningCode: null, message: null,
      },
      polishedText: 'Final text',
      finalTranscript: 'Raw text',
    })
    vi.mocked(writeText).mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce(undefined)
    render(<Capsule />)
    expect(writeText).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'capsule.copyResult' }))
    fireEvent.click(await screen.findByRole('button', { name: 'common.retry' }))
    expect(await screen.findByText('history.copied')).toBeInTheDocument()
    expect(writeText).toHaveBeenLastCalledWith('Final text')
    fireEvent.click(screen.getByRole('button', { name: 'common.close' }))
    expect(useAppStore.getState().pipelineError).toBeNull()
  })

  it('keeps the same capture controls when preparation finishes quickly', () => {
    useAppStore.setState({ pipelineState: 'preparing' })
    render(<Capsule />)

    const cancel = screen.getByRole('button', { name: 'capsule.cancelRecording' })
    expect(screen.queryByText('capsule.preparing')).not.toBeInTheDocument()
    expect(screen.queryByText('00:00')).not.toBeInTheDocument()
    act(() => useAppStore.setState({ pipelineState: 'recording' }))
    expect(screen.getByRole('button', { name: 'capsule.cancelRecording' })).toBe(cancel)
    expect(screen.getByText('00:00')).toBeInTheDocument()
  })

  it('shows a preparation label when startup takes longer', () => {
    vi.useFakeTimers()
    try {
      useAppStore.setState({ pipelineState: 'preparing' })
      render(<Capsule />)
      act(() => vi.advanceTimersByTime(1000))
      expect(screen.getByText('capsule.preparing')).toBeInTheDocument()
      act(() => useAppStore.setState({ pipelineState: 'recording' }))
      expect(screen.queryByText('capsule.preparing')).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders transcribing state with partial transcript when available', () => {
    useAppStore.setState({
      pipelineState: 'transcribing',
      partialTranscript: 'hello world',
    })

    render(<Capsule />)

    expect(screen.getByText(/hello world/)).toBeInTheDocument()
  })

  it('renders thinking state during polishing', () => {
    useAppStore.setState({ pipelineState: 'polishing' })

    render(<Capsule />)

    expect(screen.getByText('capsule.thinking')).toBeInTheDocument()
  })

  it('starts dictation when the idle capsule is clicked', () => {
    const { container } = render(<Capsule />)
    const shell = container.querySelector('.jelly-capsule')
    expect(shell).toBeTruthy()

    pointer(shell as Element, 'pointerdown')
    pointer(shell as Element, 'pointerup')

    expect(invoke).toHaveBeenCalledWith('start_recording')
  })

  it.each(['pointercancel', 'pointerleave'])('does not start after %s', (event) => {
    const { container } = render(<Capsule />)
    const shell = container.querySelector('.jelly-capsule') as Element
    pointer(shell, 'pointerdown')
    pointer(shell, event)
    pointer(shell, 'pointerup')
    expect(invoke).not.toHaveBeenCalledWith('start_recording')
  })

  it.each(['idle', 'recording'] as const)(
    'does not trigger a recording action after dragging while %s',
    (state) => {
      useAppStore.setState({ pipelineState: state })
      const { container } = render(<Capsule />)
      const shell = container.querySelector('[style*="width"]') as Element
      pointer(shell, 'pointerdown', 10, 10)
      pointer(shell, 'pointermove', 20, 20)
      pointer(shell, 'pointerup', 20, 20)
      expect(invoke).not.toHaveBeenCalledWith('start_recording')
      expect(invoke).not.toHaveBeenCalledWith('stop_recording')
    },
  )

  it('does not stop or restart when the cancel control is clicked', () => {
    useAppStore.setState({ pipelineState: 'recording' })
    render(<Capsule />)
    const button = screen.getByRole('button', { name: 'capsule.cancelRecording' })
    pointer(button, 'pointerdown')
    pointer(button, 'pointerup')
    fireEvent.click(button)
    expect(invoke).not.toHaveBeenCalledWith('start_recording')
    expect(invoke).not.toHaveBeenCalledWith('stop_recording')
  })

  it('renders Ask recording in the capsule and stops Ask when clicked', () => {
    useAppStore.setState({ pipelineState: 'ask_recording' })

    render(<Capsule />)

    expect(screen.getByText('ask.title')).toBeInTheDocument()
    expect(screen.getByText('ask.title')).toHaveClass('whitespace-nowrap')
    expect(screen.getByText('00:00')).toBeInTheDocument()

    pointer(screen.getByText('ask.title'), 'pointerdown')
    pointer(screen.getByText('ask.title'), 'pointerup')

    expect(stopAskFlow).toHaveBeenCalledTimes(1)
  })

  it('renders Ask thinking in the capsule', () => {
    useAppStore.setState({ pipelineState: 'ask_thinking' })

    render(<Capsule />)

    expect(screen.getByText('ask.title')).toBeInTheDocument()
    expect(screen.getByText('ask.title')).toHaveClass('whitespace-nowrap')
    expect(screen.getByText('ask.thinking')).toBeInTheDocument()
  })

  it('shows the language chip only while Translate is recording', () => {
    useAppStore.setState({
      pipelineState: 'recording',
      activeVoiceMode: 'dictate',
      config: {
        ...useAppStore.getState().config,
        translation: { targets: ['en', 'ja'], active_target: 'en' },
      },
    })
    const { rerender } = render(<Capsule />)

    expect(screen.queryByRole('button', { name: 'capsule.translationTarget en' })).toBeNull()

    useAppStore.setState({ activeVoiceMode: 'translate' })
    rerender(<Capsule />)
    expect(screen.getByRole('button', { name: 'capsule.translationTarget en' })).toBeInTheDocument()

    useAppStore.setState({ pipelineState: 'transcribing' })
    rerender(<Capsule />)
    expect(screen.queryByRole('button', { name: 'capsule.translationTarget en' })).toBeNull()
  })

  it('switches the active target without restarting or stopping recording', async () => {
    useAppStore.setState({
      pipelineState: 'recording',
      activeVoiceMode: 'translate',
      config: {
        ...useAppStore.getState().config,
        translation: { targets: ['en', 'ja'], active_target: 'en' },
      },
    })
    render(<Capsule />)

    fireEvent.pointerDown(screen.getByRole('button', { name: 'capsule.translationTarget en' }))
    fireEvent.click(screen.getByRole('button', { name: 'capsule.translationTarget en' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: '日本語' }))

    await waitFor(() => expect(setActiveTranslationTarget).toHaveBeenCalledWith('ja'))
    expect(invoke).not.toHaveBeenCalledWith('stop_recording')
    expect(invoke).not.toHaveBeenCalledWith('start_recording')
    expect(useAppStore.getState().config.translation.active_target).toBe('ja')
  })

  it('keeps the capsule shell at 200 by 36 and closes the target menu on Escape', async () => {
    useAppStore.setState({
      pipelineState: 'recording',
      activeVoiceMode: 'translate',
      config: {
        ...useAppStore.getState().config,
        translation: { targets: ['en', 'ja'], active_target: 'en' },
      },
    })
    const { container } = render(<Capsule />)
    const chip = screen.getByRole('button', { name: 'capsule.translationTarget en' })

    fireEvent.click(chip)
    expect(screen.getByRole('menu', { name: 'capsule.translationTargets' })).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('menu', { name: 'capsule.translationTargets' })).toBeNull()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'capsule.translationTarget en' })).toHaveFocus(),
    )

    const shell = container.querySelector('.jelly-capsule-active') as HTMLElement
    expect(shell.style.width).toBe('200px')
    expect(shell.style.height).toBe('36px')
  })
})
