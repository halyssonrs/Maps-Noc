import { FiberSwatch } from './CableInterior';
import type { diagramFiberIndex } from './opticalDiagramView';

type Index = ReturnType<typeof diagramFiberIndex>;
export function LocalFiberSummary({ index, fiberId, trace }: { index: Index; fiberId: number; trace: ReturnType<Index['trace']> }) {
  const fiber = index.fibers.get(fiberId);
  if (!fiber) return null;
  return <div className="local-fiber-summary" aria-label="Caminho da fibra nesta caixa">
    <p><FiberSwatch {...fiber.terminal} /> <strong>{fiber.label}</strong>
      <small>{fiber.terminal.color ? ` · Cor da fibra: ${fiber.terminal.color}` : ' · Cor da fibra não cadastrada'}</small></p>
    {trace.branches.length > 0 && <ul aria-label="Divisões ópticas no caminho">
      {trace.branches.map(branch => <li key={branch.id}><strong>{branch.mode}:</strong> {branch.label}</li>)}
    </ul>}
    {trace.ends.length > 0 && <ul aria-label="Limites do caminho documentado">
      {trace.ends.map(end => <li data-gap={!end.next} key={`${end.direction}:${end.key}`}>
        <strong>{end.direction === 'upstream' ? 'A montante' : 'A jusante'}:</strong> {end.label}
        {end.next ? ` · Outra ponta documentada: ${end.next}` : end.pendingAt
          ? ` · Terminação distante não documentada em ${end.pendingAt}.` : ' · Caminho documentado termina aqui.'}
      </li>)}
    </ul>}
  </div>;
}
