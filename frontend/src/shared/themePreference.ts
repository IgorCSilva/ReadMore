const THEME_STORAGE_KEY = 'readmore_theme'
const DEFAULT_THEME: ThemeChoice = 'system'

export type ThemeChoice = 'system' | 'light' | 'dark'

export const THEME_CHOICES: ThemeChoice[] = ['system', 'light', 'dark']

// Cached on first read, same "resolve once, reuse for the session" idiom as
// languagePreference.ts's getLangPair.
let cached: ThemeChoice | null = null

// "system" is the ABSENCE of data-theme, not a data-theme="system" value:
// App.vue scopes its prefers-color-scheme block to :root:not([data-theme]),
// so stamping any value at all opts out of the OS preference. Removing the
// attribute is what hands control back to it.
function applyTheme(choice: ThemeChoice): void {
  if (choice === 'system') {
    document.documentElement.removeAttribute('data-theme')
    return
  }
  document.documentElement.setAttribute('data-theme', choice)
}

export function getTheme(): ThemeChoice {
  if (cached === null) {
    const stored = localStorage.getItem(THEME_STORAGE_KEY) as ThemeChoice | null
    // Guards against a stale/hand-edited value pinning the app to a theme
    // with no palette behind it — anything unrecognized falls back to the OS.
    cached = stored && THEME_CHOICES.includes(stored) ? stored : DEFAULT_THEME
  }
  return cached
}

export function setTheme(choice: ThemeChoice): void {
  cached = choice
  localStorage.setItem(THEME_STORAGE_KEY, choice)
  applyTheme(choice)
}

// Applies the stored (or default) theme immediately on app startup, so a full
// page load/refresh reflects a previously saved choice right away instead of
// only after a live in-session change via SettingsPage — mirrors
// applyStoredAccent.
export function applyStoredTheme(): void {
  applyTheme(getTheme())
}

// Test-only: `cached` is a module-level singleton, so without this, a test
// that saves a preference would leak it into every later test in the same
// file — same reasoning as languagePreference.ts's
// resetLangPreferenceForTests.
export function resetThemePreferenceForTests(): void {
  cached = null
}
