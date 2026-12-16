import { useMemo, useState } from 'react';
import { fiberUsageColors, fiberUsageLabels, matchesFiberUsage, type FiberUsageFilter, type FiberUsageRow, type FiberUsageState } from './fiberUsage';
import './fiberUsage.css';

const states = Object.keys(fiberUsageLabels) as FiberUsageState[];
const mapLabels: Record<FiberUsageState, string> = {
  free: 'Com fibra livre', occupied: 'Ocupadas, sem livres', reserved: 'Tem reserva',
  maintenance: 'Tem manutenção', unknown: 'Cadastro incompleto',
};

function Swatch({ state }: { state: FiberUsageState }) {
  return <i aria-hidden="true" style={{ background: fiberUsageColors[state] }} />;
}

export function FiberUsageLegend({ filter }: { filter: FiberUsageFilter }) {
  return <section className="fiber-usage-key" aria-label="Legenda de utilização das fibras">
    <strong>Utilização das fibras</strong>
    <div className="fiber-usage-legend">{(filter === 'all' ? states : [filter]).map(state =>
      <span key={state}><Swatch state={state} />{filter === 'all' ? mapLabels[state] : fiberUsageLabels[state]}</span>
    )}</div>
  </section>;
}

export function FiberUsagePanel({ rows, filter, onFilter, onLocate }: {
  rows: FiberUsageRow[]; filter: FiberUsageFilter; onFilter: (filter: FiberUsageFilter) => void;
  onLocate: (geometry: FiberUsageRow['geometry']) => void;
}) {
  const [query, setQuery] = useState('');
  const results = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('pt-BR');
    return rows.filter(row => matchesFiberUsage(row, filter) && (!term ||
      `${row.code} ${row.name}`.toLocaleLowerCase('pt-BR').includes(term)))
      .sort((a, b) => a.code.localeCompare(b.code, 'pt-BR', { numeric: true }));
  }, [rows, filter, query]);
  return <section className="inv-stack fiber-usage-panel" aria-label="Consulta de utilização das fibras">
    <p className="inv-muted">O mapa mostra o inventário, não a passagem de sinal. Fibra sem cadastro não conta como livre.</p>
    <label>Estado das fibras
      <select value={filter} onChange={event => onFilter(event.target.value as FiberUsageFilter)}>
        <option value="all">Todos os cabos</option>
        {states.map(state => <option value={state} key={state}>{fiberUsageLabels[state]}</option>)}
      </select>
    </label>
    <details>
      <summary>Inspecionar cabos ({results.length})</summary>
      <label>Buscar cabo
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Código ou nome" />
      </label>
      {!results.length && <p>Nenhum cabo com traçado no recorte e filtro atuais.</p>}
      <ul>{results.slice(0, 50).map(row => <li key={row.id}>
        <button className="inv-secondary" type="button" onClick={() => onLocate(row.geometry)}><Swatch state={filter === 'all' ? row.state : filter} /> {row.code}</button>
        <div>{row.counts.free} livres · {row.counts.occupied} ocupadas · {row.counts.reserved} reservadas · {row.counts.maintenance} em manutenção</div>
        <small>{row.registered} cadastradas · {row.expected == null ? 'capacidade nominal não informada' : `${row.expected} no modelo`}
          {Boolean(row.missing) && ` · ${row.missing} faltam cadastrar`}
          {Boolean(row.counts.unknown) && ` · ${row.counts.unknown} têm estado indefinido`}
          {row.incomplete && ' · verificar cadastro'}</small>
      </li>)}</ul>
      {results.length > 50 && <small>Mostrando os 50 primeiros resultados. Use a busca para encontrar outros cabos.</small>}
    </details>
    {filter === 'all' && <small>Em cabos mistos, a cor prioriza manutenção, reserva e cadastro incompleto. Filtre por estado para ver todos os cabos com fibras daquele tipo.</small>}
  </section>;
}
