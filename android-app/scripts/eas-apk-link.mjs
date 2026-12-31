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
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.map((l) => `- ${l}`).join('\n') + '\n');
