#!/usr/bin/env node
// Prepara a geração do Vinha Equipe no robô: acha (ou cria, na primeira vez) o projeto "vinha-equipe" na mesma conta
// do Expo do app das igrejas e grava o ambiente no eas.json (só na cópia do robô, nunca no repositório).
import {appendFileSync, readFileSync, writeFileSync} from 'node:fs';

const need = ['EXPO_TOKEN', 'EXPO_PROJECT_ID', 'EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY'];
for (const k of need) if (!process.env[k]) throw Error(`Falta ${k} no ambiente do robô.`);
if (!/^sb_publishable_/.test(process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY)) throw Error('Use somente a chave pública.');
const slug = 'vinha-equipe';

async function expo(query, variables) {
  const r = await fetch('https://api.expo.dev/graphql', {
    method: 'POST',
    headers: {'content-type': 'application/json', authorization: 'Bearer ' + process.env.EXPO_TOKEN},
    body: JSON.stringify({query, variables}),
  });
  return r.json();
}
const fail = (what, j) => Error(`${what}: ${j?.errors?.map((e) => e.message).join('; ') || 'sem resposta do Expo'}`);

// EXPO_PROJECT_ID é o projeto do app das igrejas: dele sai a conta dona dos aplicativos.
const main = await expo('query($id:String!){app{byId(appId:$id){ownerAccount{id name}}}}', {id: process.env.EXPO_PROJECT_ID});
const account = main?.data?.app?.byId?.ownerAccount;
if (!account?.id || !/^[a-z0-9_-]+$/i.test(account.name)) throw fail('Conta do Expo não encontrada', main);

const found = await expo('query($name:String!){app{byFullName(fullName:$name){id}}}', {name: `@${account.name}/${slug}`});
let id = found?.data?.app?.byFullName?.id;
if (!id) {
  // Só cria quando o Expo confirma que o projeto não existe; qualquer outra falha para o robô.
  if (!found?.errors?.length || found.errors.some((e) => e.extensions?.errorCode !== 'EXPERIENCE_NOT_FOUND')) throw fail('Não foi possível consultar o projeto', found);
  const made = await expo('mutation($input:AppInput!){app{createApp(appInput:$input){id}}}', {input: {accountId: account.id, projectName: slug}});
  id = made?.data?.app?.createApp?.id;
  if (!id) throw fail('Não foi possível criar o projeto', made);
  console.log(`Projeto ${slug} criado no Expo.`);
}
if (!/^[0-9a-f-]{36}$/.test(id)) throw Error('Identificador do projeto inválido.');

const env = {
  EXPO_PROJECT_ID: id,
  EXPO_OWNER: account.name,
  EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
};
const file = new URL('../eas.json', import.meta.url),
  eas = JSON.parse(readFileSync(file, 'utf8'));
for (const p of ['preview', 'production']) eas.build[p].env = {...(eas.build[p].env || {}), ...env};
writeFileSync(file, JSON.stringify(eas, null, 2) + '\n');
if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `EXPO_PROJECT_ID=${id}\nEXPO_OWNER=${account.name}\n`);
console.log('Ambiente do Vinha Equipe preparado.');
