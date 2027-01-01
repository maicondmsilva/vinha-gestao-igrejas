// Kids · recepção (Vinha Equipe e painel): código do comprovante e mensagens das recusas do banco.

/** Código do comprovante: 32 bytes aleatórios em hexadecimal (o banco guarda só o hash). */
export function receiptCode(bytes: Uint8Array) {
  if (bytes.length !== 32) throw Error('Comprovante inválido.');
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function receptionError(message: string) {
  if (/kids_guardian_required/.test(message)) return 'Esse adulto não está autorizado a levar ou buscar esta criança.';
  if (/kids_capacity_full/.test(message)) return 'Essa sala está cheia. Escolha outra sala.';
  if (/kids_reserved_capacity/.test(message)) return 'As vagas livres desta sala estão reservadas por outras famílias. Escolha outra sala.';
  if (/kids_child_not_ready/.test(message)) return 'O cadastro desta criança está arquivado. Procure a secretaria.';
  if (/kids_session_not_open/.test(message)) return 'A sessão não está aberta.';
  if (/kids_hold_or_transfer_pending/.test(message)) return 'A coordenação protegeu a saída desta criança. Chame a coordenação.';
  if (/kids_receipt_recovery_required/.test(message)) return 'Tentativas demais com um código errado. Use “Sem comprovante” e confira quem está buscando.';
  if (/kids_possible_duplicate/.test(message)) return 'Essa criança já está cadastrada. Busque pelo nome.';
  if (/kids_phone_required/.test(message)) return 'Informe o telefone do responsável com DDD.';
  if (/kids_guardian_revoked/.test(message)) return 'A igreja retirou a autorização desse adulto. Chame a coordenação.';
  if (/kids_supervision_required/.test(message)) return 'A criança já está na sala: só a coordenação inclui um novo responsável agora.';
  if (/kids_session_not_ready/.test(message)) return 'A sessão precisa de ao menos uma sala ativa.';
  if (/kids_room_overlap/.test(message)) return 'Uma das salas está em uso em outra sessão aberta agora.';
  if (/kids_children_present/.test(message)) return 'Há criança com saída protegida. Resolva antes de encerrar.';
  if (/kids_invalid/.test(message)) return 'Confira os dados e tente de novo.';
  if (/kids_version_conflict/.test(message)) return 'Os dados mudaram. Atualize e tente de novo.';
  if (/kids_access_denied/.test(message)) return 'Você não está na recepção desta sessão.';
  return 'Não foi possível registrar agora. Tente de novo.';
}

/** Dados que a recepção recebe ao ler o QR Code da reserva (kids_pass). */
export type KidsPass = {
  found: boolean;
  reservation: string | null;
  sessionId: string;
  session: string;
  sessionStatus: string;
  groupId: string;
  room: string | null;
  profileId: string;
  child: string;
  care: string | null;
  reservedBy: string | null;
  guardians: {id: string; name: string; relationship: string; temporary: boolean; validUntil: string | null}[];
  attendance: {id: string; version: number; status: 'present' | 'out'; tag: number | null; guardian?: string | null} | null;
};
/** O código de 64 caracteres dentro do QR (pode vir sozinho ou dentro de um link). */
export const kidsPassCode = (scanned: string) => /[a-f0-9]{64}/i.exec(scanned || '')?.[0].toLowerCase() || '';

/** Idade em meses completos no dia informado. */
export function ageMonths(birthDate: string | null | undefined, on: string | number | Date = Date.now()) {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(birthDate || '');
  if (!m) return null;
  const d = new Date(on),
    months = (d.getFullYear() - Number(m[1])) * 12 + (d.getMonth() + 1 - Number(m[2])) - (d.getDate() < Number(m[3]) ? 1 : 0);
  return months < 0 ? null : months;
}
export function ageLabel(months: number | null) {
  if (months === null) return '';
  const years = Math.floor(months / 12);
  return years ? years + (years === 1 ? ' ano' : ' anos') : months + (months === 1 ? ' mês' : ' meses');
}
type Room = {id: string; capacity: number; occupied: number; reserved?: number; minMonths?: number; maxMonths?: number};
const fits = (g: Room, months: number | null) =>
  months !== null && g.minMonths !== undefined && g.maxMonths !== undefined && months >= g.minMonths && months <= g.maxMonths;
/** Sala sugerida na entrada: a da idade da criança e com mais vagas. Sem sala da idade, a única que houver. */
export function suggestRoom(groups: Room[], birthDate: string | null | undefined, on?: string | number | Date) {
  const months = ageMonths(birthDate, on),
    free = (g: Room) => g.capacity - g.occupied - (g.reserved || 0),
    open = groups.filter((g) => free(g) > 0),
    best = open.filter((g) => fits(g, months)).sort((a, b) => free(b) - free(a))[0];
  return best?.id || (open.length === 1 ? open[0]!.id : '');
}
/** Aviso (não impede) quando a sala escolhida é de outra idade. */
export const roomAgeNote = (g: Room | undefined, birthDate: string | null | undefined, on?: string | number | Date) => {
  const months = ageMonths(birthDate, on);
  return g && months !== null && g.minMonths !== undefined && !fits(g, months)
    ? `Esta turma é de outra idade (a criança tem ${ageLabel(months)}). Pode continuar se for o combinado.`
    : '';
};
/** Data digitada (31/12/2020) no formato do banco. */
export function birthToIso(value: string) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!m) return '';
  const iso = `${m[3]}-${m[2]}-${m[1]}`,
    d = new Date(iso + 'T12:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : '';
}
/** Coloca as barras enquanto a pessoa digita a data. */
export const birthMask = (value: string) =>
  value
    .replace(/\D/g, '')
    .slice(0, 8)
    .replace(/^(\d{2})(\d)/, '$1/$2')
    .replace(/^(\d{2}\/\d{2})(\d)/, '$1/$2');
export const kidsRelationships = ['Mãe', 'Pai', 'Avó ou avô', 'Tia ou tio', 'Responsável'];
