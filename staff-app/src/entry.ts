// Entrada de eventos: com internet confere no servidor; sem internet usa a lista guardada e envia depois.
import {useSyncExternalStore} from 'react';
import {CryptoDigestAlgorithm, digestStringAsync, randomUUID} from 'expo-crypto';
import {supabase} from './supabase';
import {ApiError} from '../../shared/contract/errors.ts';
import {
  decideOffline,
  expired,
  isEntryList,
  keepUsed,
  needsReview,
  type EntryAnswer,
  type EntryList,
  type EntryScan,
  type EntryUsed,
  type OfflineDecision,
} from '../../shared/event-entry.ts';
import {changed, durable, isOffline, isOnline, keys, read, remove, setOnline, subscribe, within, write} from './store';

export type EntryPlace = {org: string; unit: string; event: string; title: string};
type Queued = EntryScan & EntryPlace & {name: string; ticket: string};
export type Review = EntryAnswer & {title: string; at: string};
type Saved = {list: EntryList; skew: number};
export type ScanResult = (EntryAnswer | OfflineDecision) & {offline: boolean};
type State = {queue: Queued[]; review: Review[]; problem: string};

let state: State = {queue: read<Queued[]>('entry.queue') || [], review: read<Review[]>('entry.review') || [], problem: ''};
const set = (s: Partial<State>) => {
  state = {...state, ...s};
  if (s.queue) write('entry.queue', s.queue);
  if (s.review) write('entry.review', s.review);
  changed();
};
const snapshot = () => state;
export const useEntry = () => useSyncExternalStore(subscribe, snapshot, snapshot);

// A lista aberta fica na memória: uma igreja grande tem milhares de nomes.
let open: {event: string; saved: Saved | null} | null = null;
function saved(event: string): Saved | null {
  // Sem armazenamento, uma entrada sem internet se perderia ao fechar o app: só vale a conferência no servidor.
  if (!durable) return null;
  if (open?.event !== event) {
    const s = read<Saved>('entry.list.' + event);
    open = {event, saved: s && isEntryList(s.list) ? s : null};
  }
  return open.saved;
}
const used = (event: string) => read<EntryUsed>('entry.used.' + event) || {};
const mark = (event: string, h: string, at: string) => write('entry.used.' + event, {...used(event), [h]: at});

export const listInfo = (event: string) => {
  const s = saved(event);
  return s ? {people: s.list.items.length, at: s.list.now} : null;
};
export const hasList = (event: string) => keys('entry.list.' + event).length > 0;

async function call<T>(p: EntryPlace, action: 'list' | 'sync', data: object, ms: number): Promise<T> {
  const work = (async () => {
    if (!supabase) throw new ApiError({error: 'Aplicativo sem configuração do servidor.'}, 400);
    // Sessão vencida sem internet para renovar: conta como sem conexão, não como acesso negado.
    if (!(await supabase.auth.getSession()).data.session) throw new ApiError({error: 'Sem conexão. Confira a internet e tente de novo.'}, 0);
    const r = await supabase.rpc('event_entry', {p_org: p.org, p_unit: p.unit, p_event: p.event, p_action: action, p_data: data});
    if (r.error)
      throw new ApiError(
        {
          error:
            r.status === 0
              ? 'Sem conexão. Confira a internet e tente de novo.'
              : r.error.code === '42501'
                ? 'Seu acesso não permite validar entradas neste evento.'
                : r.error.code === '40001'
                  ? 'Este evento não está publicado. Confira com a organização.'
                  : 'Não foi possível conferir agora. Tente de novo.',
        },
        r.error.code === '42501' ? 403 : r.status,
      );
    return r.data as T;
  })();
  work.catch(() => undefined);
  const v = await within(work, ms);
  setOnline(true);
  return v;
}

/** Baixa a lista do evento (nomes e resumo dos códigos) para validar sem internet. */
export async function refreshList(p: EntryPlace): Promise<void> {
  try {
    const list = await call<EntryList>(p, 'list', {}, 20000);
    if (!isEntryList(list)) throw new ApiError({error: 'Não foi possível ler a lista do evento.'}, 500);
    const s: Saved = {list, skew: Date.parse(list.now) - Date.now()};
    write('entry.list.' + p.event, s);
    write('entry.used.' + p.event, keepUsed(used(p.event), list, state.queue, Date.parse(list.now) - 5000));
    if (!open || open.event === p.event) open = {event: p.event, saved: s};
    set({});
  } catch (e) {
    if (isOffline(e)) setOnline(false);
    // Perdeu o acesso ao evento: a lista sai do aparelho.
    else if (e instanceof ApiError && e.status === 403) {
      remove('entry.list.' + p.event);
      if (open?.event === p.event) open = null;
      set({});
    }
    throw e;
  }
}

export async function scanEntry(p: EntryPlace, code: string): Promise<ScanResult> {
  const h = await digestStringAsync(CryptoDigestAlgorithm.SHA256, code.toLowerCase()),
    s = saved(p.event),
    now = Date.now() + (s?.skew || 0),
    at = new Date(now).toISOString(),
    id = randomUUID(),
    before = used(p.event)[h];
  // Já entrou por este aparelho: responde na hora, mesmo antes de a leitura guardada ser enviada.
  if (before) {
    const who = s?.list.items.find((i) => i.h === h);
    return {result: 'already', name: who?.n || '', ticket: who?.t || '', first: before, offline: !isOnline()};
  }
  if (isOnline() || !s) {
    try {
      const a = (await call<{items: EntryAnswer[]}>(p, 'sync', {entries: [{id, h, at, offline: false}]}, 6000)).items[0]!;
      if (a.result === 'ok' || a.result === 'already') mark(p.event, h, a.first || at);
      return {...a, offline: false};
    } catch (e) {
      if (!isOffline(e)) throw e;
      setOnline(false);
      if (!s) throw e;
    }
  }
  const d = decideOffline(s!.list, {}, h, now);
  if (d.result === 'ok') {
    // O mesmo id da tentativa com internet: se ela chegou ao servidor, o reenvio não vira duplicidade.
    set({queue: [...state.queue, {...p, id, h, at, offline: true, name: d.name, ticket: d.ticket}]});
    mark(p.event, h, at);
  }
  return {...d, offline: true};
}

let syncing = false;
/** Envia as entradas guardadas. Só sai da fila o que o servidor respondeu. */
export async function syncEntries(): Promise<void> {
  if (syncing || !state.queue.length) return;
  syncing = true;
  let problem = '';
  try {
    for (const event of [...new Set(state.queue.map((q) => q.event))]) {
      for (;;) {
        const part = state.queue.filter((q) => q.event === event).slice(0, 100);
        if (!part.length) break;
        try {
          const r = await call<{items: EntryAnswer[]}>(part[0]!, 'sync', {entries: part.map(({id, h, at}) => ({id, h, at, offline: true}))}, 20000);
          const answers = new Map(r.items.map((a) => [a.id, a]));
          if (!part.some((q) => answers.has(q.id))) throw new ApiError({error: 'O servidor não confirmou as entradas.'}, 500);
          const review = part.flatMap((q) => {
            const a = answers.get(q.id);
            return a && needsReview(q, a) ? [{...a, name: a.name || q.name, ticket: a.ticket || q.ticket, title: q.title, at: q.at}] : [];
          });
          set({queue: state.queue.filter((q) => !answers.has(q.id)), ...(review.length ? {review: [...state.review, ...review]} : {})});
        } catch (e) {
          if (isOffline(e)) return setOnline(false);
          // Um evento com problema não segura os outros; as leituras dele continuam guardadas.
          problem = (e as Error).message;
          break;
        }
      }
    }
  } finally {
    syncing = false;
    if (state.problem !== problem) set({problem});
  }
}
export const reviewed = () => set({review: []});

/** Ao abrir o app: listas de eventos encerrados saem do aparelho. */
export function purgeEntries() {
  // O servidor aceita envios até 7 dias depois do evento; passado esse prazo com folga, a leitura não tem mais para onde ir.
  const limit = Date.now() - 30 * 86400000;
  if (state.queue.some((q) => Date.parse(q.at) < limit)) set({queue: state.queue.filter((q) => Date.parse(q.at) >= limit)});
  for (const k of keys('entry.list.')) {
    const s = read<Saved>(k),
      event = k.slice('entry.list.'.length);
    if (s && isEntryList(s.list) && !expired(s.list, Date.now())) continue;
    remove(k);
    if (!state.queue.some((q) => q.event === event)) remove('entry.used.' + event);
  }
}
/** Ao sair da conta: nomes saem do aparelho; entradas ainda não enviadas ficam (só com o resumo do código). */
export function forgetEntries() {
  open = null;
  for (const k of [...keys('entry.list.'), ...keys('cache.')]) remove(k);
  set({queue: state.queue.map((q) => ({...q, name: '', ticket: ''})), review: []});
}
