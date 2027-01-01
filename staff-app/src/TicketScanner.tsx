import {useCallback, useEffect, useRef, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, Text, View} from 'react-native';
import {useKeepAwake} from 'expo-keep-awake';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {CameraView, useCameraPermissions} from 'expo-camera';
import * as Haptics from 'expo-haptics';
import {api, ticketCode, type Unit} from './api';
import type {StaffEvent} from '../../shared/contract/staff.ts';
import {reviewText} from '../../shared/event-entry.ts';
import {isOffline, isOnline, useOnline, withCache} from './store';
import {hasList, listInfo, refreshList, reviewed, scanEntry, syncEntries, useEntry, type EntryPlace, type ScanResult} from './entry';
import {colors, ui} from './theme';
import {Empty, Ghost, Header, Icon, Loading, Notice, Primary, useBack, usePad} from './parts';

type Event = StaffEvent;
type Result = {tone: 'ok' | 'warn' | 'danger'; title: string; detail: string};
const hour = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit'});
const place = (org: string, unit: Unit, e: Event): EntryPlace => ({org, unit: unit.id, event: e.id, title: e.title});
const waitingText = (n: number) => (n === 1 ? '1 entrada para enviar' : n + ' entradas para enviar');

/** Entrance desk: scan the QR of a paid ticket, a free registration or a sale pickup. */
export default function TicketScanner({org, unit, back}: {org: string; unit: Unit; back: () => void}) {
  const pad = usePad(),
    online = useOnline(),
    {queue, review, problem} = useEntry();
  const [events, setEvents] = useState<Event[] | null>(null),
    [event, setEvent] = useState<Event | null>(null),
    [error, setError] = useState('');
  useBack(() => (event ? setEvent(null) : back()));
  const load = useCallback(() => {
    setError('');
    void syncEntries();
    withCache('events.' + unit.id, () =>
      api<{items: Event[]}>('/api/programming?' + new URLSearchParams({unit: unit.id, action: 'list', section: 'proximos', page: '1', size: '30'}), org),
    )
      .then(async (d) => {
        setEvents(d.items || []);
        if (!isOnline()) return;
        // Eventos de hoje e de amanhã já ficam prontos para o caso de a internet cair na porta.
        const near = (d.items || []).filter((e) => Date.parse(e.starts_at) < Date.now() + 36 * 3600000).slice(0, 5);
        for (const e of near) await refreshList(place(org, unit, e)).catch(() => undefined);
      })
      .catch((e) => setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org, unit.id]);
  useEffect(load, [load]);
  if (event) return <Scanner org={org} unit={unit} event={event} back={() => setEvent(null)} />;
  return (
    <>
      <Header over={unit.name} title="Validar entrada" back={back} />
      <ScrollView contentContainerStyle={pad} refreshControl={<RefreshControl refreshing={false} onRefresh={load} colors={[colors.brand]} />}>
        {!!review.length && (
          <View style={[ui.card, {borderColor: colors.warn, borderWidth: 2, gap: 12}]}>
            <Text style={ui.h2}>{review.length === 1 ? 'Confira 1 entrada' : `Confira ${review.length} entradas`}</Text>
            <Text style={ui.copy}>Foram liberadas aqui sem internet, mas o servidor encontrou um problema ao receber.</Text>
            {review.slice(0, 20).map((r) => (
              <View key={r.id} style={{borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10}}>
                <Text style={{color: colors.text, fontSize: 15, fontWeight: '700'}}>{r.name || 'Ingresso sem nome'}</Text>
                <Text style={ui.copy}>
                  {r.title}, lido às {hour(r.at)}. {reviewText(r, hour)}
                </Text>
              </View>
            ))}
            {review.length > 20 && <Text style={ui.copy}>E mais {review.length - 20}.</Text>}
            <Ghost label="Já conferi" icon="checkmark" onPress={reviewed} />
          </View>
        )}
        {!online && <Notice tone="warn" text="Sem internet. Os eventos marcados como prontos continuam funcionando." retry={load} />}
        {!!queue.length && <Notice tone="warn" text={waitingText(queue.length) + '. ' + (problem || 'O envio é automático.')} />}
        <Text style={ui.h2}>Escolha o evento</Text>
        {error ? (
          <Notice tone="danger" text={error} retry={load} />
        ) : !events ? (
          <Loading label="Buscando eventos…" />
        ) : !events.length ? (
          <Empty
            icon="calendar-outline"
            title="Nenhum evento por aqui"
            text="Eventos e vendas desta igreja aparecem aqui assim que forem publicados no painel."
          />
        ) : (
          events.map((e) => (
            <Pressable
              key={e.id}
              accessibilityRole="button"
              style={({pressed}) => [ui.card, {flexDirection: 'row', alignItems: 'center', gap: 14}, pressed && {backgroundColor: colors.brandSoft}]}
              onPress={() => setEvent(e)}
            >
              <View style={{width: 54, paddingVertical: 8, borderRadius: 14, backgroundColor: colors.brandSoft, alignItems: 'center'}}>
                <Text style={{color: colors.brandDark, fontSize: 20, fontWeight: '800'}}>{new Date(e.starts_at).getDate()}</Text>
                <Text style={{color: colors.brand, fontSize: 13, fontWeight: '700'}}>
                  {new Date(e.starts_at).toLocaleDateString('pt-BR', {month: 'short'}).replace('.', '')}
                </Text>
              </View>
              <View style={{flex: 1, gap: 2}}>
                <Text style={ui.h2}>{e.title}</Text>
                <Text style={ui.copy}>
                  {new Date(e.starts_at).toLocaleString('pt-BR', {weekday: 'long', hour: '2-digit', minute: '2-digit'})}
                  {e.commerce_mode === 'sale' ? ' · Retirada de vendas' : ''}
                </Text>
                {hasList(e.id) && (
                  <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
                    <Icon name="checkmark-circle" size={16} color={colors.ok} />
                    <Text style={{color: colors.ok, fontSize: 14, fontWeight: '700'}}>Pronto para usar sem internet</Text>
                  </View>
                )}
              </View>
              <Icon name="chevron-forward" size={20} color={colors.muted} />
            </Pressable>
          ))
        )}
      </ScrollView>
    </>
  );
}

/** O que a pessoa da porta vê depois de cada leitura. */
function resultOf(r: ScanResult): Result {
  const who = 'name' in r ? [r.name, r.ticket].filter(Boolean).join(' · ') : '';
  if (r.result === 'ok')
    return {tone: 'ok', title: 'Entrada liberada', detail: (who || 'Ingresso válido para este evento.') + (r.offline ? '\nGuardada neste aparelho.' : '')};
  if (r.result === 'already')
    return {
      tone: 'warn',
      title: 'Entrada já registrada',
      detail:
        (who ? who + '\n' : '') + (r.first ? `Este QR já entrou às ${hour(r.first)}.` : 'Este QR já foi usado.') + ' Confira com a pessoa antes de liberar.',
    };
  if (r.result === 'closed')
    return {tone: 'danger', title: 'Fora do horário', detail: 'A entrada deste evento não está aberta agora. Confira o dia e o horário com a organização.'};
  if (r.result === 'unknown')
    return {
      tone: 'warn',
      title: 'Não está na lista',
      detail: 'Pode ser uma inscrição feita depois da última atualização. Confira com a organização ou leia de novo com internet.',
    };
  return {tone: 'danger', title: 'Não liberar', detail: 'QR Code inválido para este evento, ou inscrição sem confirmação.'};
}

function Scanner({org, unit, event, back}: {org: string; unit: Unit; event: Event; back: () => void}) {
  const [permission, requestPermission] = useCameraPermissions(),
    [result, setResult] = useState<Result | null>(null),
    [busy, setBusy] = useState(false),
    [count, setCount] = useState(0),
    last = useRef<{code: string; at: number}>({code: '', at: 0});
  const inset = useSafeAreaInsets(),
    reading = useRef(false),
    online = useOnline(),
    {queue} = useEntry(),
    info = listInfo(event.id),
    waiting = queue.filter((q) => q.event === event.id).length,
    at = useRef(place(org, unit, event)).current;
  useKeepAwake();
  // Com internet, renova a lista a cada 3 minutos; sem internet, tenta voltar a cada 20 segundos.
  useEffect(() => {
    const renew = () => void refreshList(at).then(syncEntries, () => undefined);
    renew();
    const t = setInterval(renew, online ? 180000 : 20000);
    return () => clearInterval(t);
  }, [at, online]);
  async function onScan(raw: string) {
    const code = ticketCode(raw),
      now = Date.now();
    if (reading.current || !code || (code === last.current.code && now - last.current.at < 4000)) return;
    last.current = {code, at: now};
    reading.current = true;
    setBusy(true);
    try {
      const r = await scanEntry(at, code);
      setResult(resultOf(r));
      if (r.result === 'ok') setCount((n) => n + 1);
      void Haptics.notificationAsync(
        r.result === 'ok'
          ? Haptics.NotificationFeedbackType.Success
          : r.result === 'already' || r.result === 'unknown'
            ? Haptics.NotificationFeedbackType.Warning
            : Haptics.NotificationFeedbackType.Error,
      );
    } catch (e) {
      // Falha de conexão não é ingresso inválido: pede nova leitura do mesmo QR.
      last.current = {code: '', at: 0};
      setResult({
        tone: 'warn',
        title: 'Não foi possível conferir',
        detail: isOffline(e) ? 'Este evento ainda não tem lista guardada. Conecte à internet e leia o QR Code de novo antes de liberar.' : (e as Error).message,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      // A contagem para ignorar o mesmo QR começa depois da resposta.
      if (last.current.code) last.current.at = Date.now();
      reading.current = false;
      setBusy(false);
    }
  }
  const tone = result ? {ok: colors.ok, warn: colors.warn, danger: colors.danger}[result.tone] : colors.brandDark,
    icon = result ? ({ok: 'checkmark-circle', warn: 'alert-circle', danger: 'close-circle'} as const)[result.tone] : 'scan-outline';
  return (
    <>
      <Header over={unit.name} title={event.title} back={back}>
        <View accessibilityLiveRegion="polite" style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>
          <Icon name={online ? 'cloud-done-outline' : 'cloud-offline-outline'} size={20} color={online ? colors.brandSoft : colors.gold} />
          <Text style={{flex: 1, color: online ? colors.brandSoft : colors.gold, fontSize: 14, lineHeight: 20, fontWeight: '600'}}>
            {online
              ? info
                ? 'Com internet. Lista pronta se a conexão cair.'
                : 'Preparando a lista para usar sem internet…'
              : info
                ? `Sem internet. Usando a lista das ${hour(info.at)}, com ${info.people} ${info.people === 1 ? 'pessoa' : 'pessoas'}.`
                : 'Sem internet e sem lista guardada.'}
            {waiting ? ' ' + waitingText(waiting) + '.' : ''}
          </Text>
        </View>
      </Header>
      {!permission ? (
        <Loading label="Preparando a câmera…" />
      ) : !permission.granted ? (
        <View style={ui.pad}>
          <Empty icon="camera-outline" title="Libere a câmera" text="Ela é usada só para ler o QR Code dos ingressos neste aparelho.">
            <Primary label="Permitir câmera" onPress={() => void requestPermission()} />
          </Empty>
        </View>
      ) : (
        <View style={{flex: 1, marginTop: -24, backgroundColor: '#000', zIndex: -1}}>
          <CameraView style={{flex: 1}} facing="back" barcodeScannerSettings={{barcodeTypes: ['qr']}} onBarcodeScanned={(s) => void onScan(s.data)} />
          <View
            style={{
              backgroundColor: tone,
              padding: 20,
              paddingBottom: inset.bottom + 20,
              gap: 8,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              marginTop: -24,
            }}
            accessibilityLiveRegion="assertive"
          >
            <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
              <Icon name={busy ? 'hourglass-outline' : icon} size={34} color={colors.onBrand} />
              <Text style={{flex: 1, color: colors.onBrand, fontSize: 24, fontWeight: '800'}}>
                {busy ? 'Conferindo…' : result ? result.title : 'Aponte para o QR Code'}
              </Text>
            </View>
            {!!result && !busy && <Text style={{color: colors.onBrand, fontSize: 16, lineHeight: 23}}>{result.detail}</Text>}
            <Text style={{color: colors.onBrand, fontSize: 14}}>
              {count} {count === 1 ? 'entrada liberada' : 'entradas liberadas'} neste aparelho
            </Text>
          </View>
        </View>
      )}
    </>
  );
}
