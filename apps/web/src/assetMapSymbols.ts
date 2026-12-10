export const markerColors = {
  graphite: { name: 'Grafite', hex: '#515d68' },
  white: { name: 'Branco', hex: '#f1f5f9' },
  gray: { name: 'Cinza', hex: '#9aa6b5' },
  yellow: { name: 'Amarelo', hex: '#facc15' },
  orange: { name: 'Laranja', hex: '#fb923c' },
  green: { name: 'Verde', hex: '#4ade80' },
  blue: { name: 'Azul', hex: '#60a5fa' },
  red: { name: 'Vermelho', hex: '#f87171' },
  purple: { name: 'Roxo', hex: '#c084fc' },
} as const;
export type MarkerColor = keyof typeof markerColors;
export const opticalMarkerKinds = ['cto', 'splice', 'ont'] as const;
export type OpticalMarkerKind = typeof opticalMarkerKinds[number];

const defaults: Record<OpticalMarkerKind, string> = {
  cto: '#38c5ba',
  splice: '#e5a260',
  ont: '#d0e5f8',
};

export function isOpticalMarkerKind(kind: string): kind is OpticalMarkerKind {
  return kind === 'cto' || kind === 'splice' || kind === 'ont';
}

export function markerHousingColor(kind: OpticalMarkerKind, color?: MarkerColor | null) {
  return color && Object.hasOwn(markerColors, color) ? markerColors[color].hex : defaults[kind];
}

export function markerSprite(kind: OpticalMarkerKind, color?: MarkerColor | null) {
  return color && Object.hasOwn(markerColors, color) ? `${kind}-${color}` : kind;
}

// The enclosure is colored; monochrome details and the separate NOC badge are not.
export function paintOpticalMarker(ctx: CanvasRenderingContext2D, kind: OpticalMarkerKind, color: string) {
  ctx.translate(20, 20);
  ctx.fillStyle = 'rgba(9, 18, 30, 0.72)';
  ctx.beginPath();
  ctx.arc(0, 0, 18, 0, 2 * Math.PI);
  ctx.fill();
  ctx.strokeStyle = color + '9e';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const shade = ctx.createLinearGradient(0, -10, 8, 10);
  shade.addColorStop(0, '#ffffff48');
  shade.addColorStop(0.48, '#ffffff00');
  shade.addColorStop(1, '#0b152a60');
  const body = (x: number, y: number, width: number, height: number, r: number | number[]) => {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, r);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillStyle = shade;
    ctx.fill();
    ctx.strokeStyle = '#0a1421';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  };
  const mark = (x: number, y: number, width: number, height: number, fill = '#152133') => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 0.8);
    ctx.fill();
  };

  if (kind === 'cto') {
    // Tall distribution enclosure: lid, latches and a bank of drop entries.
    body(-10, -13, 20, 25, 4);
    body(-7, -10, 14, 14, 2);
    mark(-11, -7, 3, 4);
    mark(8, -7, 3, 4);
    mark(-4, -7, 8, 2, '#edf5fbaf');
    for (const x of [-6.8, -2.2, 2.4]) {
      mark(x, 7, 3.1, 4);
      mark(x + 0.6, 12, 1.7, 2.8, '#c4d2df');
    }
  } else if (kind === 'splice') {
    // Dome splice closure: ribbed cap, seal ring and cable glands underneath.
    body(-8.2, -14, 16.4, 23, [8, 8, 2, 2]);
    for (const x of [-5, -1, 3]) mark(x, -7, 1.45, 13, '#26313cb6');
    body(-11, 6, 22, 5, 1.6);
    mark(-6.4, 11, 4.5, 4, '#a8b6bf');
    mark(2, 11, 4.5, 4, '#a8b6bf');
  } else {
    // Low-profile subscriber terminal: stepped front, ventilation and LEDs.
    body(-13, -8, 26, 16, [4, 4, 2.5, 2.5]);
    mark(-12, 3, 24, 4, '#172432');
    for (const x of [-8.8, -5.7, -2.6, 0.5]) mark(x, 4.1, 1.8, 1.5, '#f3f7fd');
    for (const x of [3.6, 6.2, 8.8]) mark(x, -5.3, 1.15, 5.5, '#26313c8f');
    mark(5.4, 4.1, 4.2, 1.5, '#71859a');
  }
}
