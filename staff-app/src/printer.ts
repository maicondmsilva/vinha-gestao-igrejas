// Impressora térmica Bluetooth (Android): etiqueta da criança e comprovante do responsável.
import {useSyncExternalStore} from 'react';
import {PermissionsAndroid, Platform} from 'react-native';
import {requireOptionalNativeModule} from 'expo';
import QRCode from 'qrcode';
import {supabase} from './supabase';
import {receptionError} from '../../shared/kids-reception.ts';
import {
  childLabel,
  fromBase64,
  guardianReceipt,
  isLabelPaper,
  printerBytes,
  toBase64,
  type KidsLabel,
  type LabelArt,
  type LabelPaper,
} from '../../shared/kids-label.ts';
import {changed, read, remove, subscribe, write} from './store';

export type PairedPrinter = {name: string; address: string};
/** Uma impressora por aparelho. care: alergias por extenso; receipt: comprovante junto; auto: imprime ao registrar. */
export type PrinterSetup = PairedPrinter & {paper: LabelPaper; care: boolean; receipt: boolean; auto: boolean};
type Native = {
  paired(): Promise<PairedPrinter[]>;
  render(width: number, height: number, ops: string): Promise<{raster: string; png: string}>;
  write(address: string, data: string): Promise<boolean>;
};
const native = requireOptionalNativeModule<Native>('VinhaPrinter');
export const canPrint = !!native;

const load = () => {
  const s = read<PrinterSetup>('printer');
  return s && s.address && isLabelPaper(s.paper) ? s : null;
};
let setup = load();
export const getPrinter = () => setup;
export const usePrinter = () => useSyncExternalStore(subscribe, getPrinter, getPrinter);
export function savePrinter(s: PrinterSetup | null) {
  setup = s;
  if (s) write('printer', s);
  else remove('printer');
  changed();
}

const messages: [RegExp, string][] = [
  [/BT_OFF|desligado/, 'O Bluetooth está desligado. Ligue e tente de novo.'],
  [/BT_PERMISSION|próximos/, 'Permita o acesso a dispositivos próximos para falar com a impressora.'],
  [/BT_UNAVAILABLE/, 'Este aparelho não tem Bluetooth.'],
  [/BT_CONNECT|impressora/, 'A impressora não respondeu. Confira se ela está ligada, perto e com papel.'],
];
export function printError(e: unknown): string {
  const x = e as {code?: string; message?: string; shown?: boolean};
  if (x.shown) return x.message || '';
  return messages.find(([r]) => r.test(`${x.code || ''} ${x.message || ''}`))?.[1] || 'Não foi possível imprimir agora. Tente de novo.';
}
const shown = (message: string) => Object.assign(Error(message), {shown: true});

async function allow() {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 31) return;
  const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT!);
  if (r !== 'granted')
    throw shown(
      r === 'never_ask_again'
        ? 'O acesso a dispositivos próximos está bloqueado. Libere nas permissões do aplicativo, nas configurações do celular.'
        : 'Permita o acesso a dispositivos próximos para falar com a impressora.',
    );
}
export async function pairedPrinters(): Promise<PairedPrinter[]> {
  if (!native) return [];
  await allow();
  return native.paired();
}

export const sampleLabel: KidsLabel = {
  child: 'Maria Clara Exemplo',
  tag: 27,
  room: 'Sala Azul',
  className: 'Maternal',
  session: 'Kids domingo manhã',
  day: new Date().toLocaleDateString('pt-BR'),
  time: '',
  unit: 'Igreja',
  care: 'Alergias: amendoim\nFotos: não autorizadas',
};
const qrRows = (value: string) => {
  const m = QRCode.create(value, {errorCorrectionLevel: 'M'}).modules;
  return Array.from({length: m.size}, (_, y) => Array.from({length: m.size}, (_x, x) => (m.get(x, y) ? '1' : '0')).join(''));
};
const draw = (a: LabelArt) => native!.render(a.width, a.height, JSON.stringify(a.ops));
/** Imagem igual à que sai no papel. */
export async function previewLabel(paper: LabelPaper, care: boolean): Promise<{uri: string; ratio: number} | null> {
  if (!native) return null;
  const a = childLabel(sampleLabel, paper, care);
  return {uri: 'data:image/png;base64,' + (await draw(a)).png, ratio: a.width / a.height};
}

let line: Promise<unknown> = Promise.resolve();
async function send(s: PrinterSetup, arts: LabelArt[]) {
  const parts: number[] = [];
  for (const a of arts) for (const b of printerBytes(a, fromBase64((await draw(a)).raster), s.paper)) parts.push(b);
  const data = toBase64(Uint8Array.from(parts));
  // Uma impressão por vez: duas crianças seguidas não disputam a conexão.
  const job = line.then(
    () => native!.write(s.address, data),
    () => native!.write(s.address, data),
  );
  line = job.catch(() => undefined);
  await job;
}
const ready = () => {
  if (!native) throw shown('Atualize o Vinha Equipe para imprimir etiquetas.');
  if (!setup) throw shown('Escolha a impressora em Recepção → Impressora de etiquetas.');
  return setup;
};
export async function printTest() {
  const s = ready();
  await allow();
  await send(s, [childLabel(sampleLabel, s.paper, s.care), ...(s.receipt ? [guardianReceipt(sampleLabel, s.paper, qrRows('0'.repeat(64)))] : [])]);
}
/** Etiqueta da criança que entrou e, com `code`, o comprovante para a retirada. */
export async function printKids(org: string, unit: string, attendance: string, code?: string) {
  const s = ready();
  await allow();
  if (!supabase) throw shown('Aplicativo sem configuração do servidor.');
  const r = await supabase.rpc('kids_label', {p_org: org, p_unit: unit, p_attendance: attendance});
  if (r.error) throw shown(receptionError(r.error.message));
  const d = r.data as KidsLabel;
  await send(s, [childLabel(d, s.paper, s.care), ...(code && s.receipt ? [guardianReceipt(d, s.paper, qrRows(code))] : [])]);
}
