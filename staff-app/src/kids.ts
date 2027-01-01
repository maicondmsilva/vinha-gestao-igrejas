// Kids calls of the Vinha Equipe screens. Same contract and endpoints as the panel.
import {Platform} from 'react-native';
import {randomUUID} from 'expo-crypto';
import {api} from './api';
import type {KidsOperationCommand, KidsOperationsPage} from '../../shared/contract/kids.ts';

const platform = Platform.OS === 'android' || Platform.OS === 'ios' ? Platform.OS : 'other';
const station = (unit: string) => '/api/kids-station?' + new URLSearchParams({unit});
/** Registers this device as a reception station (Kids coordination or session supervisor). */
export const registerStation = (org: string, unit: string, name: string) =>
  api<{ok: true; id: string; name: string}>(station(unit), org, {method: 'POST', body: {action: 'register', data: {name: name.slice(0, 60), platform}}});
/** Keeps the station alive; fails with status 423 once the coordination turns it off. */
export const stationHeartbeat = (org: string, unit: string, id: string) =>
  api<{ok: true; active: true}>(station(unit), org, {method: 'POST', body: {action: 'heartbeat', id}});

/** Current session board in the church's time zone, with every present child (the server answers 50 per page). */
export async function kidsPage(org: string, unit: string, sessionId?: string) {
  const read = (session?: string | null, after?: string) =>
    api<KidsOperationsPage & {timezone?: string}>(
      '/api/kids-operations?' + new URLSearchParams({unitId: unit, ...(session ? {sessionId: session} : {}), ...(after ? {after} : {}), status: 'present'}),
      org,
    );
  const first = await read(sessionId),
    items = [...first.items];
  let next = first.nextCursor;
  for (let n = 0; next && n < 40; n++) {
    const more = await read(first.sessionId, next);
    items.push(...more.items);
    next = more.nextCursor;
  }
  return {...first, items: [...new Map(items.map((i) => [i.id, i])).values()], nextCursor: next};
}
/** Opens or closes the session (Kids supervision), with the same checks as the panel. */
export const kidsSessionState = (org: string, unit: string, session: {id: string; version: number}, status: 'open' | 'closed', releasePresent = false) =>
  kidsCommand(org, unit, {
    requestId: randomUUID(),
    action: 'sessionState',
    id: session.id,
    version: session.version,
    data: releasePresent ? {status, releasePresent} : {status},
  });
/** Entry and exit. Each command carries its own requestId, so a retry after a lost connection never duplicates it. */
export const kidsCommand = (org: string, unit: string, command: KidsOperationCommand) =>
  api<{ok: true; id: string; version: number}>('/api/kids-operations?' + new URLSearchParams({unitId: unit}), org, {method: 'POST', body: command});
