import type { ReactNode } from 'react';
import { cableFiberLayout, type CableMark, type LaidFiber } from './cableLayout';
import type { CableRecord, CableTemplate, Fiber } from './inventory';

export function FiberSwatch({ color, tracer }: CableMark) {
  return color ? <span aria-hidden="true" className="fiber-dot" style={{
    backgroundColor: color,
    backgroundImage: tracer ? `linear-gradient(90deg, transparent 34%, ${tracer} 34% 65%, transparent 65%)` : undefined,
  }} /> : null;
}

export function CableInterior({ cable, template, fibers, actions }: {
  cable?: CableRecord;
  template?: CableTemplate;
  fibers: Fiber[];
  actions?: (fiber: LaidFiber) => ReactNode;
}) {
  const groups = cableFiberLayout(cable, template, fibers);
  return <div className="cable-interior" aria-label="Interior do cabo">
    {[...groups].map(([tube, group]) => <section className="cable-tube" key={tube} style={{ borderInlineStartColor: group.mark.color }}>
      <h4><FiberSwatch {...group.mark} />{tube ? `Tubo ${tube}` : 'Fibras sem tubo cadastrado'}
        {group.mark.mark && <small> · {group.mark.mark}</small>}</h4>
      <ul className="cable-strands">{group.fibers.map(fiber => <li key={fiber.id}>
        <strong><FiberSwatch {...fiber} /><span>Fibra {fiber.strand}</span></strong>
        {Boolean(fiber.tube || fiber.mark) && <small>{[fiber.tube ? `Posição ${fiber.position}` : null, fiber.mark].filter(Boolean).join(' · ')}</small>}
        {actions?.(fiber)}
      </li>)}</ul>
    </section>)}
  </div>;
}
