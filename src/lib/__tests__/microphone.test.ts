import { afterEach, expect, it, vi } from 'vitest'
import { listMicrophones } from '../microphone'

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('keeps previously discovered microphones selectable when a fresh webview hides device IDs', async () => {
  const defaultInput = { kind: 'audioinput', deviceId: 'default', label: 'System default' }
  const internal = { kind: 'audioinput', deviceId: 'internal', label: 'Microphone array' }
  const virtual = { kind: 'audioinput', deviceId: 'virtual', label: 'Virtual microphone' }
  const hidden = { kind: 'audioinput', deviceId: '', label: '' }
  const enumerateDevices = vi
    .fn()
    .mockResolvedValueOnce([hidden])
    .mockResolvedValueOnce([defaultInput, internal, virtual])
    .mockResolvedValueOnce([hidden])
    .mockResolvedValueOnce([defaultInput, internal])
  vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices } })

  await expect(listMicrophones()).resolves.toEqual({ defaultLabel: '', devices: [] })
  const options = [internal, virtual].map(({ deviceId, label }) => ({ deviceId, label }))
  await expect(listMicrophones()).resolves.toEqual({
    defaultLabel: 'System default',
    devices: options,
  })
  vi.resetModules()
  const freshWebview = await import('../microphone')
  await expect(freshWebview.listMicrophones()).resolves.toEqual({
    defaultLabel: '',
    devices: options,
  })
  await expect(freshWebview.listMicrophones()).resolves.toEqual({
    defaultLabel: 'System default',
    devices: options.slice(0, 1),
  })
})
