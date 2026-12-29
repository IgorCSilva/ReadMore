import { beforeEach, describe, expect, it } from 'vitest'
import {
  applyStoredTheme,
  getTheme,
  resetThemePreferenceForTests,
  setTheme,
} from './themePreference'

describe('themePreference', () => {
  beforeEach(() => {
    localStorage.clear()
    resetThemePreferenceForTests()
    document.documentElement.removeAttribute('data-theme')
  })

  it('defaults to following the OS when nothing is stored', () => {
    expect(getTheme()).toBe('system')
  })

  it('stamps data-theme for an explicit choice', () => {
    setTheme('light')

    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect(localStorage.getItem('readmore_theme')).toBe('light')
  })

  // The CSS contract: App.vue scopes its prefers-color-scheme block to
  // :root:not([data-theme]), so "system" MUST clear the attribute rather than
  // stamp its own value, or a light-mode OS would keep rendering dark.
  it('clears data-theme when switching back to system', () => {
    setTheme('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')

    setTheme('system')

    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
    expect(localStorage.getItem('readmore_theme')).toBe('system')
  })

  it('reapplies a stored choice on startup', () => {
    localStorage.setItem('readmore_theme', 'light')

    applyStoredTheme()

    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
  })

  it('leaves the attribute alone on startup when following the OS', () => {
    applyStoredTheme()

    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
  })

  it('falls back to system for an unrecognized stored value', () => {
    localStorage.setItem('readmore_theme', 'solarized')

    applyStoredTheme()

    expect(getTheme()).toBe('system')
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
  })
})
