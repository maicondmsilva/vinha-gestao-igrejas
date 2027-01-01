// Kids · chamar o responsável: textos usados pelo Vinha Equipe e pelo app da igreja.
export type KidsCallReason = 'diaper' | 'crying' | 'health' | 'pickup' | 'other';
export const kidsCallReasons: [KidsCallReason, string][] = [
  ['pickup', 'Buscar agora'],
  ['crying', 'Chorando'],
  ['diaper', 'Troca de fralda'],
  ['health', 'Saúde'],
  ['other', 'Outro'],
];
export type KidsCall = {
  id: string;
  attendance?: string;
  child: string;
  reason: KidsCallReason;
  reasonText?: string;
  message: string;
  createdAt: string;
  answer: 'coming' | 'ok' | null;
  /** Resultado no telão; ausente quando o chamado foi só no aplicativo. */
  screen?: ProjectorState | null;
};
/** Resposta do Holyrics: key = chave errada, token = token sem permissão, offline = computador do telão desligado. */
export type ProjectorState = 'ok' | 'waiting' | 'key' | 'token' | 'offline' | 'network' | 'not_sent' | 'error' | 'none';
export type KidsContact = {name: string; relationship: string; phone: string; app: boolean; brought: boolean};

const time = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit'});

/** Situação do último chamado, para a equipe da sala. */
export function kidsCallAnswer(c: Pick<KidsCall, 'answer' | 'createdAt'>) {
  if (c.answer === 'coming') return 'Responsável a caminho';
  if (c.answer === 'ok') return 'Responsável viu o aviso';
  return 'Chamado às ' + time(c.createdAt) + ' · aguardando resposta';
}

/** Chamados que ainda pedem atenção da família: sem resposta e de até 30 minutos. */
export function openKidsCalls(items: KidsCall[], now = Date.now()) {
  return items.filter((c) => !c.answer && now - Date.parse(c.createdAt) < 30 * 60 * 1000);
}

/** O que aconteceu no telão, em poucas palavras, para a equipe da sala. */
export function screenText(s: ProjectorState) {
  if (s === 'ok') return 'Apareceu no telão';
  if (s === 'waiting') return 'Enviado ao telão';
  if (s === 'offline') return 'Não apareceu no telão: computador desligado ou Holyrics fechado';
  if (s === 'key' || s === 'token') return 'Não apareceu no telão: acesso do Holyrics recusado';
  return 'Não apareceu no telão';
}
export const screenFailed = (s?: ProjectorState | null) => !!s && !['ok', 'waiting', 'none'].includes(s);

/** Resultado do teste do telão, para quem configura. */
export function projectorMessage(state: string, response = '') {
  if (state === 'ok') return 'Chegou ao Holyrics. A faixa "Teste do telão Kids pela Vinha" deve aparecer por 10 segundos.';
  if (state === 'key') return 'O Holyrics não reconhece esta chave. Copie de novo o valor de API_KEY em Arquivo › Configurações › API Server e salve aqui.';
  if (state === 'token')
    return 'A chave está certa, mas o token foi recusado. Em API Server › Gerenciar permissões, confira o token e libere a ação SetAlert para ele.';
  if (state === 'offline')
    return 'O computador do telão não respondeu. Confira se ele está ligado, com o Holyrics aberto e o acesso pela internet ativado no API Server.';
  if (state === 'network') return 'Não foi possível falar com o servidor do Holyrics agora. Tente de novo em instantes.';
  if (state === 'not_sent') return 'O envio não saiu do servidor. Avise o suporte da Vinha.';
  return 'O Holyrics respondeu com erro. Confira se o programa está aberto.' + (response ? ' Resposta: ' + response.slice(0, 160) : '');
}

/** Mensagem pronta do WhatsApp: sem o motivo nem dados de saúde. */
export const callMessage = (contact: string, child: string, room: string, church: string) =>
  `Olá, ${contact.split(' ')[0]}! Aqui é a equipe do Kids (${church}). Precisamos de você${room ? ' na ' + room : ''} para atender ${child.split(' ')[0]}. Pode vir agora?`;
