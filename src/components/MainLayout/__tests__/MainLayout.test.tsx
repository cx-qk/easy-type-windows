import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MainLayout } from '../index'
vi.mock('../AccessibilityBanner', () => ({ AccessibilityBanner: () => null }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
afterEach(() => {
  cleanup()
  window.location.hash = ''
})
describe('local desktop navigation', () => {
  it('shows the dictionary in the main sidebar and selects it directly from home', async () => {
    render(
      <MainLayout>
        <div>local input</div>
      </MainLayout>,
    )
    expect(screen.getByText('Easy Type')).toBeInTheDocument()
    const sidebar = screen.getByRole('navigation', { name: 'nav.mainNavigation' })
    expect(
      within(sidebar)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['nav.home', 'settings.dictionary', 'nav.history', 'nav.settings'])
    expect(screen.getByText('local input')).toBeInTheDocument()
    const dictionary = within(sidebar).getByRole('button', { name: 'settings.dictionary' })
    fireEvent.click(dictionary)
    await waitFor(() => expect(dictionary).toHaveAttribute('aria-current', 'page'))
    expect(window.location.hash).toBe('#/dictionary')
  })
})
