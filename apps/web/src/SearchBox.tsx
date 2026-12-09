import { MapPin, Search, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SearchResult } from './data';
import { searchDemo, searchPhoton } from './geography';

const endpoint: string | undefined = import.meta.env.VITE_PHOTON_URL?.trim();

export function SearchBox({ onSelect, inventoryResults, inventoryOnly = false, allowDemo = false }: { onSelect: (result: SearchResult) => void; inventoryResults?: SearchResult[]; inventoryOnly?: boolean; allowDemo?: boolean }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [remote, setRemote] = useState<SearchResult[]>([]);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const request = useRef<AbortController | null>(null);
  const local = searchDemo(query, allowDemo ? inventoryResults : inventoryResults ?? [], allowDemo && !inventoryOnly);
  const results = remote.length ? remote : local;

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        input.current?.focus();
      }
      if (event.key === 'Escape') setOpen(false);
    }
    function onPointer(event: PointerEvent) {
      if (event.target instanceof Node && !form.current?.contains(event.target)) setOpen(false);
    }
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
      request.current?.abort();
    };
  }, []);

  function choose(result: SearchResult) {
    update(result.label);
    setOpen(false);
    onSelect(result);
  }

  function update(value: string) {
    request.current?.abort();
    request.current = null;
    setPending(false);
    setRemote([]);
    setMessage('');
    setQuery(value);
    setOpen(Boolean(value.trim()));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (results[0]) return choose(results[0]);
    if (inventoryOnly || !endpoint || query.trim().length < 3 || pending) return;
    const controller = new AbortController();
    request.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(6500)]);
    setPending(true);
    setMessage('');
    try {
      const found = await searchPhoton(endpoint, query.trim(), signal);
      if (request.current !== controller) return;
      setRemote(found);
      if (!found.length) setMessage('Nenhum endereço encontrado.');
    } catch {
      if (request.current === controller) setMessage('A consulta de endereços está indisponível.');
    } finally {
      if (request.current === controller) setPending(false);
    }
  }

  return (
    <form ref={form} className="search" role="search" onSubmit={submit} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <Search size={18} className="search-icon shrink-0" aria-hidden="true" />
      <input
        ref={input}
        aria-label="Buscar endereço ou ativo"
        autoComplete="off"
        placeholder="Buscar endereço ou ativo..."
        value={query}
        onFocus={() => setOpen(Boolean(query.trim()))}
        onChange={(event) => update(event.target.value)}
      />
      {query
        ? <button className="plain-button" type="button" aria-label="Limpar busca" onClick={() => { update(''); input.current?.focus(); }}><X size={16} /></button>
        : <kbd className="search-shortcut">Ctrl K</kbd>}
      {open && query.trim() && (
        <div className="search-results" aria-label="Resultados da pesquisa">
          {results.map((result, index) => (
            <button key={`${result.label}-${index}`} className="search-result" type="button" onClick={() => choose(result)}>
              <MapPin size={17} className="shrink-0 text-cyan-300" />
              <span><strong>{result.label}</strong><small>{result.detail}</small></span>
            </button>
          ))}
          {!results.length && <p className="search-message" role="status">{pending ? 'Buscando endereços…' : message || 'Nenhum resultado encontrado.'}</p>}
          {!results.length && !inventoryOnly && endpoint && query.trim().length >= 3 && !pending && (
            <button className="search-external" type="submit">Consultar geocodificador</button>
          )}
          {remote.length > 0 && <p className="search-message">Endereços de contribuidores do OpenStreetMap.</p>}
        </div>
      )}
    </form>
  );
}
