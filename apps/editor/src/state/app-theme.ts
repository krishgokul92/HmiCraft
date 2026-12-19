/**
 * The editor's own appearance (07 § 7.19): night, day, or as the system is set. Night and day swap
 * the same two colors, oxblood and lume. Kept per user in localStorage; every window of the app
 * follows a change. It has nothing to do with the themes of a project.
 */
import { create } from 'zustand';

export type Appearance = 'night' | 'day' | 'system';
export type AppTheme = 'night' | 'day';

const KEY = 'hmicraft.appearance';
const DAY_QUERY = '(prefers-color-scheme: light)';

function load(): Appearance {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'day' || v === 'system' ? v : 'night';
  } catch {
    return 'night';
  }
}

function resolve(a: Appearance): AppTheme {
  if (a !== 'system') return a;
  return globalThis.matchMedia?.(DAY_QUERY).matches ? 'day' : 'night';
}

interface AppThemeState {
  appearance: Appearance;
  theme: AppTheme;
  setAppearance(a: Appearance): void;
}

export const useAppTheme = create<AppThemeState>()((set) => ({
  appearance: load(),
  theme: resolve(load()),
  setAppearance: (appearance) => {
    try {
      localStorage.setItem(KEY, appearance);
    } catch {
      // Not saved; it lasts for this session.
    }
    set({ appearance, theme: resolve(appearance) });
  },
}));

/** The area around the design, as a renderer color. Nearly neutral, so artwork colors read true. */
export function pasteboardColor(): string {
  return useAppTheme.getState().theme === 'day' ? '#D4D6C8' : '#141011';
}

/** Puts the theme on the page and follows the system and other windows. Call once at start. */
export function installAppTheme(): void {
  const apply = () => {
    document.documentElement.dataset['theme'] = useAppTheme.getState().theme;
  };
  apply();
  useAppTheme.subscribe(apply);
  const follow = () => {
    const appearance = load();
    useAppTheme.setState({ appearance, theme: resolve(appearance) });
  };
  globalThis.matchMedia?.(DAY_QUERY).addEventListener?.('change', follow);
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) follow();
  });
}
