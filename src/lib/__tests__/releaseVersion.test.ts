import { describe, expect, it } from 'vitest'
import config from '../../../src-tauri/tauri.conf.json'
import manifest from '../../../package.json'

describe('Easy Type independent desktop distribution', () => {
  it('uses the same version in the frontend and native installer', () => {
    expect(config.version).toBe(manifest.version)
  })
  it('isolates application data and disables the upstream updater feed', () => {
    expect(config.identifier).not.toBe('com.opentypeless.app')
    expect(config.productName).toBe('Easy Type')
    expect(config.plugins).not.toHaveProperty('updater')
  })
})
