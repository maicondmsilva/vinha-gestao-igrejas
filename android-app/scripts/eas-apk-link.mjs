#!/usr/bin/env node
// Lê a saída JSON do EAS (build, build:view ou build:list) e mostra o LINK DIRETO do APK, que baixa sem login no Expo.
// Escreve no log e no resumo da execução do GitHub (aba Summary).
import {appendFileSync, readFileSync} from 'node:fs';

const raw = readFileSync(0, 'utf8');
const start = raw.search(/[[{]/);
if (start < 0) {
  console.error('Saída do EAS sem JSON.');
  process.exit(1);
}
const data = JSON.parse(raw.slice(start));
const builds = (Array.isArray(data) ? data : [data]).filter((b) => b && typeof b === 'object');
const lines = builds.map((b) => {
  const url = b.artifacts?.buildUrl || b.artifacts?.applicationArchiveUrl || '';
  const when = b.completedAt || b.createdAt || '';
  const name = b.appVersion ? `versão ${b.appVersion}` : '';
  if (url) return `APK pronto (${[name, when].filter(Boolean).join(' · ')}): ${url}`;
  if (b.status === 'ERRORED') return `Build ${b.id} falhou: ${b.error?.errorCode || ''} ${b.error?.message || 'sem mensagem'}`.trim();
  return `Build ${b.id} ainda não terminou (situação: ${b.status}).`;
});
for (const l of lines) console.log(l);
// Build com falha: baixa o log do Expo e mostra as linhas de erro (para diagnosticar sem acesso ao painel do Expo).
async function logFiles(id) {
  // A linha de comando não traz os logs: pede à API do Expo com a chave do robô (EXPO_TOKEN).
  if (!process.env.EXPO_TOKEN) return [];
  const r = await fetch('https://api.expo.dev/graphql', {
    method: 'POST',
    headers: {'content-type': 'application/json', authorization: 'Bearer ' + process.env.EXPO_TOKEN},
    body: JSON.stringify({query: 'query($id:ID!){builds{byId(buildId:$id){logFiles}}}', variables: {id}}),
  });
  const j = await r.json().catch(() => ({}));
  return j?.data?.builds?.byId?.logFiles || [];
}
for (const b of builds.filter((x) => x.status === 'ERRORED')) {
  const files = b.logFiles?.length ? b.logFiles : await logFiles(b.id);
  console.log(`--- ${files.length} arquivo(s) de log ---`);
  for (const url of files) {
    try {
      const text = await (await fetch(url)).text();
      const msgs = text
        .split('\n')
        .map((line) => {
          try {
            const j = JSON.parse(line);
            return `[${j.phase || ''}] ${j.msg || ''}`;
          } catch {
            return line;
          }
        })
        .filter((m) => /error|failed|exception|cannot|not found|ERR!/i.test(m));
      console.log(`--- erros do log (${msgs.length}) ---`);
      for (const m of msgs.slice(-60)) console.log(m.slice(0, 400));
    } catch (e) {
      console.log('Não foi possível ler o log: ' + (e instanceof Error ? e.message : e));
    }
  }
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.map((l) => `- ${l}`).join('\n') + '\n');
