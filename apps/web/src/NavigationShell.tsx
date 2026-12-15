import { PanelLeftClose, PanelLeftOpen, Star, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import './navigationShell.css';

type NavShortcut = '1' | '2' | '3' | '4';

export type NavigationEntry = {
  id: string;
  label: string;
  compactLabel?: string;
  icon: LucideIcon;
  active?: boolean;
  controls?: string;
  shortcut?: NavShortcut;
  mobilePrimary?: boolean;
  pinnable?: boolean;
  onActivate: () => void;
};
export type NavigationGroup = { id: string; label: string; entries: NavigationEntry[] };

const preferencesKey = 'soul-maps-navigation-v1';
type Preferences = { compact: boolean; favorites: string[] };
function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(preferencesKey) ?? 'null');
    return {
      compact: typeof saved?.compact === 'boolean' ? saved.compact : true,
      favorites: Array.isArray(saved?.favorites)
        ? [...new Set<string>(saved.favorites.filter((id: unknown): id is string => typeof id === 'string'))].slice(0, 6) : [],
    };
  } catch {
    return { compact: true, favorites: [] };
  }
}

export function NavigationShell({ groups, mobileOpen, onDismiss, shortcutsEnabled = true }: {
  groups: NavigationGroup[];
  mobileOpen: boolean;
  onDismiss: () => void;
  shortcutsEnabled?: boolean;
}) {
  const [preferences, setPreferences] = useState(readPreferences);
  const mobileClose = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (mobileOpen) mobileClose.current?.focus();
  }, [mobileOpen]);
  const entries = groups.flatMap(group => group.entries);
  const latest = useRef({ entries, mobileOpen, onDismiss, shortcutsEnabled });
  latest.current = { entries, mobileOpen, onDismiss, shortcutsEnabled };
  const favorites = preferences.favorites.flatMap(id => {
    const entry = entries.find(item => item.id === id && item.pinnable !== false);
    return entry ? [entry] : [];
  });

  useEffect(() => {
    try { localStorage.setItem(preferencesKey, JSON.stringify(preferences)); } catch { /* storage can be unavailable */ }
  }, [preferences]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const current = latest.current;
      if (event.key === 'Escape' && current.mobileOpen && window.matchMedia('(max-width: 700px)').matches) {
        event.preventDefault();
        event.stopImmediatePropagation();
        current.onDismiss();
        document.getElementById('maps-menu-trigger')?.focus();
        return;
      }
      if (!current.shortcutsEnabled || event.defaultPrevented || event.repeat || event.isComposing ||
          !event.altKey || !event.shiftKey || event.metaKey || event.ctrlKey ||
          document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return;
      if (event.target instanceof Element &&
          event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
      const entry = current.entries.find(candidate => candidate.shortcut && event.code === 'Digit' + candidate.shortcut);
      if (!entry) return;
      event.preventDefault();
      current.onDismiss();
      entry.onActivate();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  function activate(entry: NavigationEntry) {
    if (mobileOpen) {
      onDismiss();
      document.getElementById('maps-menu-trigger')?.focus();
    }
    entry.onActivate();
  }

  function toggleFavorite(id: string) {
    setPreferences(current => {
      const applicable = current.favorites.filter(value => entries.some(entry => entry.id === value));
      return { ...current, favorites: applicable.includes(id) ? applicable.filter(value => value !== id) : [...applicable, id].slice(0, 6) };
    });
  }

  return <nav id="maps-navigation" className={'maps-nav' + (preferences.compact ? ' maps-nav-compact' : '') +
    (mobileOpen ? ' maps-nav-mobile-open' : '')} aria-label="Menu principal">
    <div className="maps-nav-toolbar">
      <span className="maps-nav-heading">Áreas do sistema</span>
      <button type="button" className="maps-nav-toggle" aria-label={preferences.compact ? 'Expandir menu lateral' : 'Recolher menu lateral'}
        title={preferences.compact ? 'Expandir menu lateral' : 'Recolher menu lateral'}
        onClick={() => setPreferences(current => ({ ...current, compact: !current.compact }))}>
        {preferences.compact ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
      </button>
      <button type="button" className="maps-nav-mobile-close" ref={mobileClose} aria-label="Fechar menu principal" onClick={() => {
        onDismiss(); document.getElementById('maps-menu-trigger')?.focus();
      }}><X size={19} /></button>
    </div>
    {favorites.length > 0 && <section className="maps-nav-group maps-nav-favorites" aria-label="Favoritos">
      <h2><Star size={13} aria-hidden="true" />Favoritos</h2>
      {favorites.map(entry => <button key={entry.id} type="button" className="maps-nav-link"
        aria-label={'Favorito: ' + entry.label} title={'Favorito: ' + entry.label} onClick={() => activate(entry)}>
        <entry.icon size={17} aria-hidden="true" /><span className="maps-nav-label">{entry.label}</span>
      </button>)}
    </section>}
    {groups.map(group => <section key={group.id} className="maps-nav-group" aria-label={group.label}>
      <h2>{group.label}</h2>
      {group.entries.map(entry => {
        const favorite = favorites.some(value => value.id === entry.id);
        const title = entry.shortcut ? `${entry.label} (Alt + Shift + ${entry.shortcut})` : entry.label;
        return <div key={entry.id} className={'maps-nav-row' + (entry.mobilePrimary ? ' maps-nav-primary' : '')}>
          <button type="button" className="maps-nav-link" title={title} aria-label={entry.label}
            aria-expanded={entry.active} aria-controls={entry.controls} aria-keyshortcuts={entry.shortcut ? `Alt+Shift+${entry.shortcut}` : undefined}
            onClick={() => activate(entry)}>
            <entry.icon size={17} aria-hidden="true" />
            <span className="maps-nav-label">{entry.label}</span>
            <span className="maps-nav-shortlabel" aria-hidden="true">{entry.compactLabel ?? entry.label}</span>
          </button>
          {entry.pinnable !== false && <button type="button" className="maps-nav-pin" aria-pressed={favorite}
            aria-label={(favorite ? 'Remover dos favoritos: ' : 'Favoritar: ') + entry.label}
            title={(favorite ? 'Remover dos favoritos: ' : 'Favoritar: ') + entry.label}
            disabled={!favorite && favorites.length >= 6} onClick={() => toggleFavorite(entry.id)}>
            <Star size={15} aria-hidden="true" />
          </button>}
        </div>;
      })}
    </section>)}
    <p className="maps-nav-help">Atalhos: Alt + Shift + 1 a 4</p>
  </nav>;
}
