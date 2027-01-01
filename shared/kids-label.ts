// Etiqueta do Kids e comprovante do responsável em impressora térmica Bluetooth.
// O desenho vira uma imagem de pontos no aparelho: acentos e QR Code saem iguais em qualquer marca.
import {parseCare} from './kids-care.ts';

export type KidsLabel = {
  child: string;
  tag: number | null;
  room: string;
  className: string;
  session: string;
  day: string;
  time: string;
  unit: string;
  care: string;
};
/** x, y, w, h e s (altura da letra) em pontos da impressora (203 por polegada). */
export type LabelOp =
  | {k: 'text'; x: number; y: number; w: number; t: string; s: number; min?: number; bold?: boolean; align?: 'left' | 'center' | 'right'; white?: boolean}
  | {k: 'box'; x: number; y: number; w: number; h: number; white?: boolean}
  | {k: 'qr'; x: number; y: number; cell: number; rows: string[]};
export type LabelArt = {width: number; height: number; ops: LabelOp[]};

/** roll = bobina contínua (linguagem ESC/POS); label = etiqueta adesiva com espaço entre uma e outra (TSPL). */
export const labelPapers = {
  roll58: {kind: 'roll', label: 'Bobina 58 mm', width: 384, height: 0, mm: [58, 0]},
  roll80: {kind: 'roll', label: 'Bobina 80 mm', width: 576, height: 0, mm: [80, 0]},
  label50x30: {kind: 'label', label: 'Etiqueta 50 × 30 mm', width: 400, height: 240, mm: [50, 30]},
  label60x40: {kind: 'label', label: 'Etiqueta 60 × 40 mm', width: 480, height: 320, mm: [60, 40]},
  label100x50: {kind: 'label', label: 'Etiqueta 100 × 50 mm', width: 800, height: 400, mm: [100, 50]},
} as const;
export type LabelPaper = keyof typeof labelPapers;
export const isLabelPaper = (v: unknown): v is LabelPaper => typeof v === 'string' && Object.hasOwn(labelPapers, v);

/** Alergias e cuidados são dados de saúde: por extenso só quando a igreja escolhe; senão, um aviso sem detalhe. */
export function careLine(care: string, show: boolean): string {
  const c = parseCare(care);
  const health = [c.allergy && 'Alergia: ' + c.allergy, c.food && 'Alimentação: ' + c.food, c.special && 'Atenção: ' + c.special, c.notes].filter(Boolean);
  if (!health.length) return '';
  return show ? health.join(' · ') : 'Atenção: ver cuidados no app';
}

const even = (v: number) => Math.round(v / 2) * 2;

/** Etiqueta da criança: nome, número, sala, aviso de cuidados e "sem fotos". */
export function childLabel(d: KidsLabel, paper: LabelPaper, showCare: boolean): LabelArt {
  const p = labelPapers[paper],
    width = p.width,
    height = p.height || even(width * 0.66),
    u = Math.min(height / 240, width / 384),
    m = Math.round(14 * u),
    inner = width - m * 2,
    care = careLine(d.care, showCare),
    photos = parseCare(d.care).noPhotos,
    names = d.child.trim().split(/\s+/),
    first = names[0] || d.child,
    rest = names.length > 1 ? names.slice(1).join(' ') : '',
    tagWidth = Math.round(118 * u),
    bar = Math.round(34 * u);
  const ops: LabelOp[] = [
    {k: 'text', x: m, y: m, w: inner - (d.tag === null ? 0 : tagWidth + m), t: first, s: Math.round(62 * u), min: Math.round(30 * u), bold: true},
    {k: 'text', x: m, y: m + Math.round(70 * u), w: inner - (d.tag === null ? 0 : tagWidth + m), t: rest, s: Math.round(26 * u), min: Math.round(20 * u)},
    {k: 'text', x: m, y: m + Math.round(108 * u), w: inner, t: d.room, s: Math.round(36 * u), min: Math.round(24 * u), bold: true},
    {k: 'text', x: m, y: m + Math.round(148 * u), w: inner, t: [d.session, d.day].filter(Boolean).join(' · '), s: Math.round(20 * u), min: Math.round(15 * u)},
  ];
  if (d.tag !== null)
    ops.push(
      {k: 'box', x: width - m - tagWidth, y: m, w: tagWidth, h: Math.round(92 * u)},
      {k: 'text', x: width - m - tagWidth, y: m + Math.round(6 * u), w: tagWidth, t: 'nº', s: Math.round(20 * u), align: 'center', white: true},
      {
        k: 'text',
        x: width - m - tagWidth + 4,
        y: m + Math.round(22 * u),
        w: tagWidth - 8,
        t: String(d.tag),
        s: Math.round(56 * u),
        min: Math.round(28 * u),
        bold: true,
        align: 'center',
        white: true,
      },
    );
  const alert = [care, photos ? 'Sem fotos' : ''].filter(Boolean).join(' · ');
  if (alert)
    ops.push(
      {k: 'box', x: 0, y: height - bar, w: width, h: bar},
      {k: 'text', x: m, y: height - bar + Math.round(4 * u), w: inner, t: alert, s: Math.round(21 * u), min: Math.round(15 * u), bold: true, white: true},
    );
  return {width, height, ops: ops.filter((o) => o.k !== 'text' || o.t)};
}

/** Comprovante do responsável: o QR Code que a recepção lê na saída. `qr` = linhas de 0 e 1 do código. */
export function guardianReceipt(d: KidsLabel, paper: LabelPaper, qr: string[]): LabelArt {
  const p = labelPapers[paper],
    width = p.width,
    first = d.child.trim().split(/\s+/)[0] || d.child,
    line = (d.tag === null ? '' : `nº ${d.tag} · `) + d.room;
  if (p.kind === 'roll') {
    const u = width / 384,
      cell = Math.floor((width * 0.72) / qr.length),
      side = cell * qr.length,
      top = Math.round(118 * u);
    return {
      width,
      height: even(top + side + Math.round(84 * u)),
      ops: [
        {
          k: 'text',
          x: 8,
          y: Math.round(8 * u),
          w: width - 16,
          t: 'Retirada de ' + first,
          s: Math.round(34 * u),
          min: Math.round(22 * u),
          bold: true,
          align: 'center',
        },
        {k: 'text', x: 8, y: Math.round(50 * u), w: width - 16, t: line, s: Math.round(26 * u), min: Math.round(18 * u), align: 'center'},
        {k: 'text', x: 8, y: Math.round(82 * u), w: width - 16, t: `${d.session} · ${d.day}`, s: Math.round(20 * u), min: Math.round(15 * u), align: 'center'},
        {k: 'qr', x: Math.floor((width - side) / 2), y: top, cell, rows: qr},
        {
          k: 'text',
          x: 8,
          y: top + side + Math.round(14 * u),
          w: width - 16,
          t: 'Mostre este código e um documento na saída.',
          s: Math.round(20 * u),
          min: Math.round(14 * u),
          align: 'center',
        },
        {k: 'text', x: 8, y: top + side + Math.round(44 * u), w: width - 16, t: d.unit, s: Math.round(18 * u), min: Math.round(14 * u), align: 'center'},
      ],
    };
  }
  const height = p.height,
    u = height / 240,
    cell = Math.floor((height - 20 * u) / (qr.length + 2)),
    side = cell * qr.length,
    x = side + cell * 2 + Math.round(20 * u),
    w = width - x - Math.round(10 * u);
  return {
    width,
    height,
    ops: [
      {k: 'qr', x: Math.round(10 * u) + cell, y: Math.round((height - side) / 2), cell, rows: qr},
      {k: 'text', x, y: Math.round(24 * u), w, t: 'Retirada', s: Math.round(22 * u), min: Math.round(14 * u)},
      {k: 'text', x, y: Math.round(50 * u), w, t: first, s: Math.round(36 * u), min: Math.round(18 * u), bold: true},
      {k: 'text', x, y: Math.round(98 * u), w, t: d.tag === null ? '' : 'nº ' + d.tag, s: Math.round(34 * u), min: Math.round(18 * u), bold: true},
      {k: 'text', x, y: Math.round(138 * u), w, t: d.room, s: Math.round(22 * u), min: Math.round(14 * u)},
      {k: 'text', x, y: Math.round(168 * u), w, t: d.day, s: Math.round(20 * u), min: Math.round(14 * u)},
      {k: 'text', x, y: Math.round(194 * u), w, t: 'Mostre na saída', s: Math.round(18 * u), min: Math.round(11 * u)},
    ].filter((o) => o.k !== 'text' || (o as {t: string}).t) as LabelOp[],
  };
}

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const join = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** Pontos (1 = preto, 8 por byte) → comandos da impressora, conforme o papel. */
export function printerBytes(art: Pick<LabelArt, 'width' | 'height'>, raster: Uint8Array, paper: LabelPaper): Uint8Array {
  const row = art.width / 8,
    p = labelPapers[paper];
  if (!Number.isInteger(row) || raster.length !== row * art.height) throw Error('Imagem da etiqueta inválida.');
  if (p.kind === 'label')
    return join([
      ascii(`SIZE ${p.mm[0]} mm,${p.mm[1]} mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 1\r\nREFERENCE 0,0\r\nCLS\r\nBITMAP 0,0,${row},${art.height},0,`),
      // Nesta linguagem o ponto preto é 0.
      raster.map((b) => b ^ 0xff),
      ascii('\r\nPRINT 1,1\r\n'),
    ]);
  const parts: Uint8Array[] = [Uint8Array.of(0x1b, 0x40)];
  // Faixas pequenas: a memória das impressoras portáteis é curta.
  for (let y = 0; y < art.height; y += 96) {
    const rows = Math.min(96, art.height - y);
    parts.push(Uint8Array.of(0x1d, 0x76, 0x30, 0, row & 255, row >> 8, rows & 255, rows >> 8), raster.subarray(y * row, (y + rows) * row));
  }
  parts.push(Uint8Array.of(0x1b, 0x64, 4, 0x1d, 0x56, 0x42, 0));
  return join(parts);
}

export function fromBase64(v: string): Uint8Array {
  return Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
}
export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 4096) s += String.fromCharCode(...b.subarray(i, i + 4096));
  return btoa(s);
}
