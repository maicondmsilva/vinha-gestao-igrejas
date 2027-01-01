// Dados que ficam no aparelho para o app abrir e validar entradas sem internet.
// Cada gravação termina antes de a tela responder: fechar o app no meio não perde uma entrada.
import {useSyncExternalStore} from 'react';
import Storage from 'expo-sqlite/kv-store';
import {ApiError} from '../../shared/contract/errors.ts';

export function read<T>(key: string): T | null {
  try {
    const v = Storage.getItemSync(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
export const write = (key: string, value: unknown) => Storage.setItemSync(key, JSON.stringify(value));
export const remove = (key: string) => void Storage.removeItemSync(key);
export const keys = (prefix: string) => Storage.getAllKeysSync().filter((k) => k.startsWith(prefix));

let online = true;
const listeners = new Set<() => void>();
export const changed = () => listeners.forEach((l) => l());
export const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const isOnline = () => online;
export function setOnline(v: boolean) {
  if (online === v) return;
  online = v;
  changed();
}
export const useOnline = () => useSyncExternalStore(subscribe, isOnline, isOnline);

/** Falha de rede (sem resposta do servidor), diferente de uma recusa do servidor. */
export const isOffline = (e: unknown) => e instanceof ApiError && (e.status === 0 || e.status >= 502);
export function within<T>(work: PromiseLike<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([
    Promise.resolve(work),
    new Promise<never>((_, no) => {
      t = setTimeout(() => no(new ApiError({error: 'Sem conexão. Confira a internet e tente de novo.'}, 0)), ms);
    }),
  ]).finally(() => clearTimeout(t));
}

/** Resposta do servidor; sem internet, a última guardada neste aparelho. */
export async function withCache<T>(key: string, fn: () => Promise<T>, ms = 8000): Promise<T> {
  const k = 'cache.' + key,
    saved = read<T>(k);
  // A resposta que chega depois do tempo ainda atualiza o que está guardado e avisa que a internet voltou.
  const live = fn().then((v) => {
    write(k, v);
    setOnline(true);
    return v;
  });
  live.catch(() => undefined);
  try {
    // Já se sabe que está sem internet: não faz a pessoa esperar de novo em cada etapa.
    return await (saved === null ? live : within(live, isOnline() ? ms : 1200));
  } catch (e) {
    if (!isOffline(e)) throw e;
    setOnline(false);
    if (saved === null) throw e;
    return saved;
  }
}
