import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Moon, Sun } from 'lucide-react';
import './theme.css';

type Theme = 'light' | 'dark';
const themeKey = 'soul-maps-ui-theme';
const ThemeContext = createContext<{ theme: Theme; toggle: () => void } | null>(null);

function readTheme(): Theme {
  try {
    return window.localStorage.getItem(themeKey) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f1f5f9' : '#0b1119');
}

// Apply the saved palette before the first render of either app entry point.
export function initializeTheme() {
  applyTheme(readTheme());
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(readTheme);

  useEffect(() => {
    applyTheme(theme);
    try {
      window.localStorage.setItem(themeKey, theme);
    } catch {
      // The choice still works for this page when storage is not available.
    }
  }, [theme]);

  return <ThemeContext.Provider value={{ theme, toggle: () => setTheme(current => current === 'dark' ? 'light' : 'dark') }}>
    {children}
  </ThemeContext.Provider>;
}

export function ThemeControl() {
  const settings = useContext(ThemeContext);
  if (!settings) return null;
  const light = settings.theme === 'light';
  return <button type="button" className="theme-control" aria-label="Tema claro" aria-pressed={light}
    title={light ? 'Ativar tema escuro' : 'Ativar tema claro'} onClick={settings.toggle}>
    {light ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
  </button>;
}
