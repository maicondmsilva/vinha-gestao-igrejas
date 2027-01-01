// Vinha Equipe: marca, abertura e sincronia dos módulos com a plataforma.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {kidsSetupError} from '../shared/kids-setup.ts';
import {receptionError} from '../shared/kids-reception.ts';
import {vinhaColors} from '../shared/design-tokens.ts';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const png = (p) => {
  const b = readFileSync(new URL('../' + p, import.meta.url));
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

test('abertura: mesma marca, tamanho e fundo na tela do sistema e no app', () => {
  const config = read('staff-app/app.config.ts'),
    opening = read('staff-app/src/Opening.tsx');
  assert.match(
    config,
    new RegExp(`'expo-splash-screen', \\{backgroundColor: '${vinhaColors.brandDark}', image: './assets/splash-icon.png', imageWidth: 120\\}`),
  );
  assert.match(opening, /width: 120, height: 120/);
  assert.match(opening, /SplashScreen\.hideAsync/);
  assert.match(opening, /isReduceMotionEnabled/);
  assert.match(read('staff-app/index.ts'), /preventAutoHideAsync/);
  assert.deepEqual(png('staff-app/assets/icon.png'), [1024, 1024]);
  assert.notDeepEqual(
    readFileSync(new URL('../staff-app/assets/icon.png', import.meta.url)),
    readFileSync(new URL('../android-app/assets/icon.png', import.meta.url)),
    'o ícone não é o modelo padrão do Expo',
  );
});

test('cores só da identidade da Vinha', () => {
  for (const f of readdirSync(new URL('../staff-app/src', import.meta.url)).filter((f) => f.endsWith('.tsx')))
    assert.deepEqual(read('staff-app/src/' + f).match(/#[0-9a-fA-F]{6}\b/g) || [], [], f);
});

test('Kids: lista completa, abrir e encerrar sessão e desativar como no painel', () => {
  const kids = read('staff-app/src/kids.ts'),
    reception = read('staff-app/src/KidsReception.tsx'),
    setup = read('staff-app/src/KidsSetupScreen.tsx');
  assert.match(kids, /nextCursor/, 'lê todas as páginas de crianças presentes');
  assert.match(reception, /kidsSessionState\(/);
  for (const t of ['Abrir e receber crianças', 'Encerrar sessão']) assert.ok(reception.includes(t), t);
  for (const a of ['room_deactivate', 'class_deactivate', 'session_archive']) assert.ok(setup.includes(a), a);
  assert.match(kidsSetupError('kids_in_open_session'), /Encerre a sessão/);
  assert.match(kidsSetupError('kids_session_not_ready'), /24 horas/);
  assert.match(receptionError('kids_child_not_ready'), /secretaria/);
});

test('totem: tela inteira, sem abas, e registrado como estação', () => {
  const hub = read('staff-app/src/KidsHub.tsx'),
    kiosk = read('staff-app/src/KidsKiosk.tsx');
  assert.ok(hub.indexOf('if (kiosk) return <KidsKiosk') < hub.indexOf('accessibilityRole="tablist"'));
  assert.match(hub, /!kiosk && back\(\)/);
  assert.match(kiosk, /stationHeartbeat/);
  assert.match(kiosk, /useKeepAwake/);
});

test('entrada e push: falha de conexão não vira ingresso inválido e envio pede confirmação', () => {
  assert.match(read('staff-app/src/TicketScanner.tsx'), /Não foi possível conferir/);
  assert.match(read('staff-app/src/PushComposer.tsx'), /Enviar agora\?/);
  assert.match(read('staff-app/App.tsx'), /Configurações → Usuários e permissões/);
});

test('robô do Vinha Equipe: projeto próprio e nenhum segredo no repositório', () => {
  const wf = read('.github/workflows/equipe-release.yml'),
    prep = read('staff-app/scripts/eas-prepare.mjs');
  assert.match(wf, /working-directory: staff-app/);
  assert.match(prep, /EXPERIENCE_NOT_FOUND/);
  assert.doesNotMatch(wf + prep, /service_role|sb_secret/);
});
