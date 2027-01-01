// Entrada de eventos no Vinha Equipe, com e sem internet. Regras puras: o app e os testes usam as mesmas.
// O aparelho recebe só o resumo (sha256) do código de cada ingresso, nunca o código que forma o QR.

/** Uma pessoa da lista: h = resumo do código, n = nome, t = tipo do ingresso, at = entrada já registrada. */
export type EntryPerson = {h: string; n: string; t: string; at: string | null};
export type EntryList = {event: string; title: string; now: string; opens: string; closes: string; items: EntryPerson[]};
/** Uma leitura feita neste aparelho. O id é criado na leitura e não muda ao reenviar. */
export type EntryScan = {id: string; h: string; at: string; offline: boolean};
export type EntryAnswer = {id: string; result: 'ok' | 'already' | 'invalid' | 'closed'; name: string; ticket: string; first: string | null};
/** Entradas confirmadas aqui depois da última lista: resumo do código → horário. */
export type EntryUsed = Record<string, string>;

export type OfflineDecision =
  | {result: 'ok'; name: string; ticket: string}
  | {result: 'already'; name: string; ticket: string; first: string}
  /** Fora da lista baixada: pode ser uma inscrição nova, então não é recusa. */
  | {result: 'unknown'}
  | {result: 'closed'};

/** Decide a entrada só com o que está no aparelho. `now` já corrigido pelo relógio do servidor. */
export function decideOffline(list: EntryList, used: EntryUsed, h: string, now: number): OfflineDecision {
  const person = list.items.find((i) => i.h === h);
  if (!person) return {result: 'unknown'};
  const first = used[h] || person.at;
  if (first) return {result: 'already', name: person.n, ticket: person.t, first};
  if (now < Date.parse(list.opens) || now > Date.parse(list.closes)) return {result: 'closed'};
  return {result: 'ok', name: person.n, ticket: person.t};
}

/**
 * Lista nova chegou: descarta as marcas locais que ela já contém. Ficam as leituras ainda não enviadas e as
 * confirmadas enquanto a lista vinha a caminho.
 */
export function keepUsed(used: EntryUsed, list: EntryList, pending: Pick<EntryScan, 'h'>[], askedAt: number): EntryUsed {
  const waiting = new Set(pending.map((p) => p.h)),
    entered = new Set(list.items.filter((i) => i.at).map((i) => i.h));
  return Object.fromEntries(Object.entries(used).filter(([h, at]) => waiting.has(h) || (!entered.has(h) && Date.parse(at) >= askedAt)));
}

/** Leituras feitas sem internet que o servidor não confirmou: a equipe precisa conferir. */
export const needsReview = (scan: Pick<EntryScan, 'offline'>, answer: EntryAnswer) => scan.offline && answer.result !== 'ok';

export const reviewText = (a: Pick<EntryAnswer, 'result' | 'first'>, time: (iso: string) => string) =>
  a.result === 'already'
    ? `O mesmo QR Code já tinha entrado em outro aparelho${a.first ? ' às ' + time(a.first) : ''}.`
    : a.result === 'closed'
      ? 'A leitura foi feita fora do horário da entrada.'
      : 'A inscrição foi cancelada ou não vale mais para este evento.';

/** Listas antigas saem do aparelho um dia depois do fim da entrada. */
export const expired = (list: Pick<EntryList, 'closes'>, now: number) => now > Date.parse(list.closes) + 86400000;

export function isEntryList(v: unknown): v is EntryList {
  const l = v as EntryList | null;
  return (
    !!l &&
    typeof l === 'object' &&
    typeof l.event === 'string' &&
    Array.isArray(l.items) &&
    [l.now, l.opens, l.closes].every((d) => Number.isFinite(Date.parse(d)))
  );
}
