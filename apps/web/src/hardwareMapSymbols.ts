import { markerColors, type MarkerColor } from './assetMapSymbols';

const hardwareColors = {
  olt: '#67b9f4', rack: '#a3b7c9', switch: '#64d6ab', router: '#a98aff',
  dio: '#f0ca78', odf: '#e7ab66', server: '#7ea4ea', optical_module: '#e6c982',
  patch_cord: '#f2ce69', splitter: '#f5b65e', pole: '#b8bcc6',
} as const;
export type HardwareKind = keyof typeof hardwareColors;
export type MarkerStyle = 'compact' | 'rack' | 'modular';
const styleLabels = {
  compact: 'Compacto',
  rack: 'Rack',
  modular: 'Chassi modular grande',
} satisfies Record<MarkerStyle, string>;

export function isHardwareKind(kind: string): kind is HardwareKind {
  return Object.hasOwn(hardwareColors, kind);
}

const oltStyles = ['compact', 'rack', 'modular'] as const;
const networkStyles = ['compact', 'rack'] as const;

export function hardwareStyles(kind: string): readonly MarkerStyle[] {
  if (kind === 'olt') return oltStyles;
  if (kind === 'router' || kind === 'switch') return networkStyles;
  return [];
}

export function hardwareStyleLabel(kind: string, style: MarkerStyle) {
  if (kind === 'olt' && style === 'rack') return 'Chassi modular compacto';
  if (kind === 'olt' && style === 'compact') return 'Painel fixo';
  return styleLabels[style];
}

export function resolveHardwareStyle(kind: HardwareKind, model?: string | null, style?: MarkerStyle | null) {
  if (style && hardwareStyles(kind).includes(style)) return style;
  const label = model?.toUpperCase() ?? '';
  if (kind === 'olt') {
    if (/\bMA5800[- ]X(?:7|15|17)\b/.test(label)) return 'modular';
    if (/\bMA5800[- ]X2\b/.test(label)) return 'rack';
    if (/\b(?:ZTE|ZXA10)\b/.test(label)) {
      if (/\bC600\b/.test(label)) return 'modular';
      if (/\bC620\b/.test(label)) return 'rack';
    }
  }
  if (kind === 'router' && /\bCCR2116\b/.test(label)) return 'rack';
  return kind === 'switch' ? 'rack' : 'compact';
}

export function hardwareColor(kind: HardwareKind, color?: MarkerColor | null) {
  return color && Object.hasOwn(markerColors, color) ? markerColors[color].hex : hardwareColors[kind];
}

export function hardwareSprite(kind: HardwareKind, color: MarkerColor | null | undefined, model?: string | null, style?: MarkerStyle | null) {
  const paletteKey = color && Object.hasOwn(markerColors, color) ? color : 'default';
  return `hw:${kind}:${resolveHardwareStyle(kind, model, style)}:${paletteKey}`;
}

export function paintHardwareSprite(ctx: CanvasRenderingContext2D, sprite: string) {
  const [prefix, kind, style, color] = sprite.split(':');
  if (prefix !== 'hw' || !isHardwareKind(kind)) return;
  paintHardware(ctx, kind, color === 'default' ? hardwareColors[kind] : hardwareColor(kind, color as MarkerColor),
    hardwareStyles(kind).find(value => value === style) ?? resolveHardwareStyle(kind));
}

export function paintHardware(ctx: CanvasRenderingContext2D, kind: HardwareKind, color: string, style: MarkerStyle) {
  ctx.translate(20, 20);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const box = (x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  };
  const line = (points: [number, number][], stroke: string, width: number) => {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const next of points.slice(1)) ctx.lineTo(...next);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  const dark = '#152132', edge = '#080f1a', led = '#ecf5ff', rim = color + '95';
  ctx.beginPath();
  ctx.arc(0, 0, 18, 0, 2 * Math.PI);
  ctx.fillStyle = '#0a1422bf';
  ctx.fill();
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1;
  ctx.stroke();

  if (kind === 'rack') {
    box(-10, -15, 20, 30, 1.7, color, edge);
    box(-7, -12, 14, 24, 1.2, dark);
    for (const y of [-10, -4.5, 1, 6.5]) {
      box(-5, y, 10, 4, 0.5, color);
      box(-3.6, y + 1.4, 1.8, 1.1, 0.4, dark);
      box(2.3, y + 1.5, 1.2, 0.8, 0.3, led);
    }
  } else if (kind === 'olt') {
    const h = style === 'modular' ? 23 : style === 'rack' ? 16 : 9;
    box(-14, -h / 2, 28, h, 1.9, color, edge);
    box(-11.5, -h / 2 + 2, 23, h - 4, 0.8, dark);
    const slots = style === 'modular' ? 7 : style === 'rack' ? 5 : 4;
    const width = 19 / slots;
    for (let i = 0; i < slots; i++) {
      box(-10.5 + width * i, -h / 2 + 3.3, width - 0.8, h - 6.6, 0.45, color);
      if (h > 9) box(-10 + width * i, 1, 1, 2.8, 0.3, dark);
    }
    box(9.2, -0.9, 1, 1.8, 0.4, led);
  } else if (kind === 'switch' || kind === 'router') {
    const rack = style === 'rack', h = rack ? 10 : 14, w = rack ? 29 : 24;
    box(-w / 2, -h / 2, w, h, rack ? 1.6 : 3, color, edge);
    box(-w / 2 + 2, rack ? -2.8 : 0, w - 4, 5.5, 1, dark);
    const count = kind === 'switch' ? 7 : 4;
    for (let i = 0; i < count; i++) {
      const x = -w / 2 + 4 + i * 2.7;
      box(x, rack ? -0.9 : 1.6, 2, 2, 0.3, color);
    }
    if (!rack) {
      for (const x of [-6, -3, 0, 3, 6]) box(x, -4, 1.1, 2.1, 0.4, dark);
    }
    if (kind === 'router') box(w / 2 - 7, rack ? -1 : 1.6, 2.7, 2.3, 0.35, led);
  } else if (kind === 'dio' || kind === 'odf') {
    const y = kind === 'odf' ? -9 : -6;
    box(-13.5, y, 27, -y * 2, 1.8, color, edge);
    for (const row of (kind === 'odf' ? [-5.5, 1.5] : [-2])) {
      box(-10.5, row - 1, 21, 5, 0.6, dark);
      for (const x of [-8.6, -4.5, -0.4, 3.7, 7.8]) box(x, row, 2.3, 3, 0.5, color);
    }
  } else if (kind === 'server') {
    box(-14, -7.5, 28, 15, 1.8, color, edge);
    for (const x of [-10.8, -5.2, 0.4]) {
      box(x, -4.4, 4.7, 8.8, 0.8, dark);
      box(x + 1, 1.6, 2.3, 1.1, 0.3, led);
    }
    for (const y of [-4.2, -1.7, 0.8, 3.3]) box(7, y, 4, 1, 0.3, dark);
  } else if (kind === 'optical_module') {
    box(-11.5, -4.8, 20, 9.6, 1.7, color, edge);
    box(4, -3.7, 6, 7.4, 0.9, dark);
    box(5.1, -2.5, 2.4, 5, 0.45, led);
    line([[9, -3.2], [13, -3.2], [13, 3.2], [9, 3.2]], color, 1.8);
    for (const x of [-9, -6.8, -4.6]) box(x, -2, 0.9, 4, 0.35, dark);
  } else if (kind === 'patch_cord') {
    line([[-11, -6], [-4, -6], [-1, -4], [-1, 4], [2, 6], [11, 6]], color, 2);
    box(-14, -9, 6, 6, 1.1, color, edge);
    box(8, 3, 6, 6, 1.1, color, edge);
  } else if (kind === 'splitter') {
    line([[-13, 0], [-7, 0]], color, 1.8);
    for (const y of [-9, -3, 3, 9]) line([[6, 0], [9, y], [13, y]], color, 1.4);
    box(-7.5, -4.7, 15, 9.4, 1.8, color, edge);
    box(-4, -1.1, 8, 2.2, 0.6, dark);
  } else {
    line([[0, -11], [0, 13]], color, 3.3);
    line([[-9, -8], [9, -8]], color, 2);
    line([[-7.5, -8], [-7.5, -11]], led, 1.6);
    line([[7.5, -8], [7.5, -11]], led, 1.6);
    line([[-6, 10], [6, 10]], color, 2.2);
  }
}
