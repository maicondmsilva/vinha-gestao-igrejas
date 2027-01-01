import {useCallback, useEffect, useRef, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, Text, View} from 'react-native';
import {useKeepAwake} from 'expo-keep-awake';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {CameraView, useCameraPermissions} from 'expo-camera';
import * as Haptics from 'expo-haptics';
import {api, ApiError, ticketCode, type Unit} from './api';
import type {StaffEvent, TicketCheckinResult} from '../../shared/contract/staff.ts';
import {colors, ui} from './theme';
import {Empty, Header, Icon, Loading, Notice, Primary, useBack, usePad} from './parts';

type Event = StaffEvent;
type Result = {tone: 'ok' | 'warn' | 'danger'; title: string; detail: string};

/** Entrance desk: scan the QR of a paid ticket, a free registration or a sale pickup. */
export default function TicketScanner({org, unit, back}: {org: string; unit: Unit; back: () => void}) {
  const pad = usePad();
  const [events, setEvents] = useState<Event[] | null>(null),
    [event, setEvent] = useState<Event | null>(null),
    [error, setError] = useState('');
  useBack(() => (event ? setEvent(null) : back()));
  const load = useCallback(() => {
    setError('');
    api<{items: Event[]}>('/api/programming?' + new URLSearchParams({unit: unit.id, action: 'list', section: 'proximos', page: '1', size: '30'}), org)
      .then((d) => setEvents(d.items || []))
      .catch((e) => setError((e as Error).message));
  }, [org, unit.id]);
  useEffect(load, [load]);
  if (event) return <Scanner org={org} unit={unit} event={event} back={() => setEvent(null)} />;
  return (
    <>
      <Header over={unit.name} title="Validar entrada" back={back} />
      <ScrollView contentContainerStyle={pad} refreshControl={<RefreshControl refreshing={false} onRefresh={load} colors={[colors.brand]} />}>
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
              </View>
              <Icon name="chevron-forward" size={20} color={colors.muted} />
            </Pressable>
          ))
        )}
      </ScrollView>
    </>
  );
}

function Scanner({org, unit, event, back}: {org: string; unit: Unit; event: Event; back: () => void}) {
  const [permission, requestPermission] = useCameraPermissions(),
    [result, setResult] = useState<Result | null>(null),
    [busy, setBusy] = useState(false),
    [count, setCount] = useState(0),
    last = useRef<{code: string; at: number}>({code: '', at: 0});
  const inset = useSafeAreaInsets(),
    reading = useRef(false);
  useKeepAwake();
  async function check(code: string) {
    // Paid tickets and sale pickups first; free registrations use the agenda check-in.
    try {
      const r = await api<TicketCheckinResult>('/api/event-tickets-admin', org, {
        method: 'POST',
        body: {unit: unit.id, event: event.id, action: 'checkin', data: {code}},
      });
      return r;
    } catch (paidError) {
      // Sem resposta do servidor não há o que conferir na agenda.
      if (paidError instanceof ApiError && paidError.status === 0) throw paidError;
      try {
        return await api<TicketCheckinResult>('/api/programming', org, {method: 'POST', body: {unit: unit.id, action: 'checkin', id: event.id, data: {code}}});
      } catch {
        throw paidError;
      }
    }
  }
  async function onScan(raw: string) {
    const code = ticketCode(raw),
      now = Date.now();
    if (reading.current || !code || (code === last.current.code && now - last.current.at < 4000)) return;
    last.current = {code, at: now};
    reading.current = true;
    setBusy(true);
    try {
      const r = await check(code);
      if (r.already) {
        setResult({
          tone: 'warn',
          title: 'Entrada já registrada',
          detail: (r.name ? r.name + ' · ' : '') + 'Este QR já foi usado. Confira com a pessoa antes de liberar.',
        });
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      } else {
        setResult({tone: 'ok', title: 'Entrada liberada', detail: r.name || 'Ingresso válido para este evento.'});
        setCount((n) => n + 1);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (e) {
      const failed = e instanceof ApiError && (e.status === 0 || e.status >= 500);
      // Falha de conexão não é ingresso inválido: pede nova leitura do mesmo QR.
      if (failed) last.current = {code: '', at: 0};
      if (failed) setResult({tone: 'warn', title: 'Não foi possível conferir', detail: 'Confira a internet e leia o QR Code de novo antes de liberar.'});
      else setResult({tone: 'danger', title: 'Não liberar', detail: (e as Error).message || 'QR inválido para este evento.'});
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      reading.current = false;
      setBusy(false);
    }
  }
  const tone = result ? {ok: colors.ok, warn: colors.warn, danger: colors.danger}[result.tone] : colors.brandDark,
    icon = result ? ({ok: 'checkmark-circle', warn: 'alert-circle', danger: 'close-circle'} as const)[result.tone] : 'scan-outline';
  return (
    <>
      <Header over={unit.name} title={event.title} back={back} />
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
