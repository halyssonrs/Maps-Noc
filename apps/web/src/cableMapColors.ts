export const cableMapPalette = [
  { fibers: 6, color: '#facc15', name: 'Amarelo' },
  { fibers: 12, color: '#22c55e', name: 'Verde' },
  { fibers: 24, color: '#3b82f6', name: 'Azul' },
  { fibers: 36, color: '#ffffff', name: 'Branco' },
  { fibers: 48, color: '#ef4444', name: 'Vermelho' },
] as const;

export const defaultCableMapColor = '#46d6e7';

export function cableMapColor(fibers: number, override?: string | null): string {
  return override && /^#[0-9a-f]{6}$/i.test(override) ? override
    : cableMapPalette.find(item => item.fibers === fibers)?.color ?? defaultCableMapColor;
}
