// Dados que ficam no aparelho para o app abrir e validar entradas sem internet.
// Cada gravação termina antes de a tela responder: fechar o app no meio não perde uma entrada.
import {useSyncExternalStore} from 'react';
import {ApiError} from '../../shared/contract/errors.ts';

type Disk = {getItemSync(k: string): string | null; setItemSync(k: string, v: string): void; removeItemSync(k: string): unknown; getAllKeysSync(): string[]};

/** Sem o armazenamento do aparelho o app abre assim mesmo: guarda só na memória e as entradas passam a exigir internet. */
function memory(): Disk {
  const m = new Map<string, string>();
  return {
    getItemSync: (k) => m.get(k) ?? null,
    setItemSync: (k, v) => void m.set(k, v),
    removeItemSync: (k) => m.delete(k),
    getAllKeysSync: () => [...m.keys()],
  };
}
function openDisk(): Disk | null {
  try {
    // require, e não import: um módulo nativo que não carrega derrubaria o app antes da primeira tela.
    const disk = (require('expo-sqlite/kv-store') as {default: Disk}).default;
    disk.getAllKeysSync();
    return disk;
  } catch (e) {
    console.warn('Armazenamento do aparelho indisponível: ' + String(e));
    return null;
  }
}
const disk = openDisk();
/** O que for gravado continua no aparelho depois de fechar o app. */
export const durable = disk !== null;
const storage = disk || memory();

export function read<T>(key: string): T | null {
  try {
    const v = storage.getItemSync(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
export const write = (key: string, value: unknown) => storage.setItemSync(key, JSON.stringify(value));
export const remove = (key: string) => void storage.removeItemSync(key);
export const keys = (prefix: string) => storage.getAllKeysSync().filter((k) => k.startsWith(prefix));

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
