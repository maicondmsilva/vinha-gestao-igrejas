// Vinha Equipe: entrada sem internet e etiqueta do Kids.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {decideOffline, expired, keepUsed, needsReview, reviewText} from '../shared/event-entry.ts';
import {careLine, childLabel, fromBase64, guardianReceipt, labelPapers, printerBytes, toBase64} from '../shared/kids-label.ts';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const list = {
  event: 'e',
  title: 'Culto',
  now: '2027-01-10T18:00:00Z',
  opens: '2027-01-10T17:00:00Z',
  closes: '2027-01-11T01:00:00Z',
  items: [
    {h: 'a', n: 'Ana', t: 'Inteira', at: null},
    {h: 'b', n: 'Beto', t: 'Meia', at: '2027-01-10T17:30:00Z'},
  ],
};
const now = Date.parse('2027-01-10T18:30:00Z');

test('sem internet: libera uma vez, avisa repetido e não recusa quem falta na lista', () => {
  assert.deepEqual(decideOffline(list, {}, 'a', now), {result: 'ok', name: 'Ana', ticket: 'Inteira'});
  assert.equal(decideOffline(list, {a: '2027-01-10T18:20:00Z'}, 'a', now).result, 'already');
  assert.equal(decideOffline(list, {}, 'b', now).first, '2027-01-10T17:30:00Z');
  assert.equal(decideOffline(list, {}, 'x', now).result, 'unknown');
  assert.equal(decideOffline(list, {}, 'a', Date.parse('2027-01-10T16:00:00Z')).result, 'closed');
  assert.equal(expired(list, now), false);
  assert.equal(expired(list, Date.parse('2027-01-12T02:00:00Z')), true);
});

test('lista nova: mantém o que ainda não foi enviado e o que entrou durante o download', () => {
  const asked = Date.parse('2027-01-10T18:00:00Z');
  const used = {a: '2027-01-10T17:10:00Z', b: '2027-01-10T17:30:00Z', c: '2027-01-10T18:00:03Z', d: '2027-01-10T17:20:00Z'};
  assert.deepEqual(Object.keys(keepUsed(used, list, [{h: 'a'}], asked)), ['a', 'c']);
});

test('conferência: só leituras sem internet que o servidor não confirmou', () => {
  const a = (result) => ({id: '1', result, name: '', ticket: '', first: '2027-01-10T17:30:00Z'});
  assert.equal(needsReview({offline: true}, a('ok')), false);
  assert.equal(needsReview({offline: true}, a('already')), true);
  assert.equal(needsReview({offline: false}, a('already')), false);
  assert.match(
    reviewText(a('already'), () => '17:30'),
    /outro aparelho às 17:30/,
  );
});

test('fila da entrada: mesmo id no reenvio e só sai o que o servidor respondeu', () => {
  const src = read('staff-app/src/entry.ts');
  assert.match(src, /answers\.has\(q\.id\)/);
  assert.match(src, /digestStringAsync/, 'guarda só o resumo do código');
  assert.match(read('staff-app/App.tsx'), /Há entradas para enviar/);
  const sql = read('supabase/migrations/20270101180000_equipe_entrada_offline_etiqueta.sql');
  assert.doesNotMatch(sql, /jsonb_build_object\([^)]*'code'/, 'a lista não leva o código do QR');
  assert.match(sql, /checkin_operator/);
});

const kid = {
  child: 'Maria Clara Souza',
  tag: 27,
  room: 'Sala Azul',
  className: 'Maternal',
  session: 'Culto',
  day: '10/01/2027',
  time: '18:30',
  unit: 'Sede',
  care: 'Alergias: amendoim\nFotos: não autorizadas',
};
const qr = Array.from({length: 37}, (_, y) => Array.from({length: 37}, (_x, x) => ((x + y) % 2 ? '1' : '0')).join(''));

test('etiqueta: dado de saúde só por extenso quando a igreja escolhe', () => {
  assert.equal(careLine(kid.care, true), 'Alergia: amendoim');
  assert.equal(careLine(kid.care, false), 'Atenção: ver cuidados no app');
  assert.equal(careLine('Fotos: não autorizadas', false), '');
  const text = (show) => JSON.stringify(childLabel(kid, 'label60x40', show).ops);
  assert.doesNotMatch(text(false), /amendoim/);
  assert.match(text(false), /Sem fotos/);
  assert.match(text(true), /amendoim/);
});

test('todo papel: desenho dentro da etiqueta e QR legível', () => {
  for (const paper of Object.keys(labelPapers))
    for (const art of [childLabel(kid, paper, true), guardianReceipt(kid, paper, qr)]) {
      assert.equal(art.width % 8, 0, paper);
      for (const o of art.ops) {
        const w = o.k === 'qr' ? o.cell * qr.length : o.w,
          h = o.k === 'qr' ? o.cell * qr.length : o.k === 'text' ? o.s : o.h;
        assert.ok(o.x >= 0 && o.y >= 0 && o.x + w <= art.width && o.y + h <= art.height, `${paper}: ${JSON.stringify(o).slice(0, 90)}`);
        if (o.k === 'qr') assert.ok(o.cell >= 4, `${paper}: módulo do QR com pelo menos 0,5 mm`);
      }
    }
});

test('comandos: bobina em faixas (ESC/POS) e etiqueta com tamanho e ponto invertido (TSPL)', () => {
  const raster = new Uint8Array(48 * 200).fill(0x0f);
  const roll = printerBytes({width: 384, height: 200}, raster, 'roll58');
  assert.deepEqual([...roll.slice(0, 10)], [0x1b, 0x40, 0x1d, 0x76, 0x30, 0, 48, 0, 96, 0]);
  assert.equal(roll.length, 2 + 3 * 8 + raster.length + 7);
  const tag = printerBytes({width: 400, height: 240}, new Uint8Array(50 * 240), 'label50x30');
  const head = String.fromCharCode(...tag.slice(0, 110));
  assert.match(head, /^SIZE 50 mm,30 mm\r\nGAP 2 mm/);
  assert.match(head, /BITMAP 0,0,50,240,0,/);
  assert.equal(tag[tag.length - 20], 0xff);
  assert.throws(() => printerBytes({width: 384, height: 10}, new Uint8Array(3), 'roll58'));
  assert.deepEqual([...fromBase64(toBase64(Uint8Array.of(0, 255, 7)))], [0, 255, 7]);
});

test('impressora: só aparelhos pareados, sem localização, e a entrada vale se a impressão falhar', () => {
  const manifest = read('staff-app/modules/vinha-printer/android/src/main/AndroidManifest.xml');
  assert.match(manifest, /BLUETOOTH_CONNECT/);
  assert.doesNotMatch(manifest, /LOCATION|BLUETOOTH_SCAN/);
  assert.match(read('staff-app/src/KidsPrinter.tsx'), /A entrada já está registrada/);
  assert.match(read('staff-app/src/printer.ts'), /requireOptionalNativeModule/);
  // Recurso nativo novo: versão nova, para a atualização sem loja não chegar a um APK que não tem a impressora.
  const pkg = JSON.parse(read('staff-app/package.json'));
  assert.equal(pkg.version, '0.2.1');
  // O expo-sqlite pronto foi feito para outra versão do núcleo do Expo e derrubava o app na abertura.
  assert.deepEqual(pkg.expo.autolinking.android.buildFromSource, ['expo-sqlite']);
  // A tela de abertura do sistema sai por tempo e ao fim da abertura, mesmo que a logo não avise que carregou.
  const opening = read('staff-app/src/Opening.tsx');
  assert.match(opening, /setTimeout\(hideSplash, \d+\)/);
  assert.match(opening, /return \(\) => \{\s*clearTimeout\(limit\);\s*hideSplash\(\);/);
  const store = read('staff-app/src/store.ts');
  assert.doesNotMatch(store, /^import .*expo-sqlite/m, 'módulo nativo de dados não pode impedir o app de abrir');
  assert.match(store, /try \{[^}]*require\('expo-sqlite\/kv-store'\)/);
});
