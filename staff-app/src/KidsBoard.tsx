import {useCallback, useEffect, useState} from 'react';
import {AppState, Linking, Pressable, RefreshControl, ScrollView, Text, TextInput, View} from 'react-native';
import {randomUUID} from 'expo-crypto';
import {supabase} from './supabase';
import {kidsPage} from './kids';
import KidsChildPhoto from './KidsChildPhoto';
import {colors, ui} from './theme';
import {Check, Chip, Empty, Ghost, Icon, Loading, Notice, Primary, usePad} from './parts';
import {SessionPicker} from './KidsReception';
import {canPrint, printError, printKids, usePrinter} from './printer';
import type {Unit} from './api';
import type {KidsOperationsPage} from '../../shared/contract/kids.ts';
import {
  callMessage,
  kidsCallAnswer,
  kidsCallReasons,
  screenFailed,
  screenText,
  type KidsCall,
  type KidsCallReason,
  type KidsContact,
  type ProjectorState,
} from '../../shared/kids-calls.ts';
import {whatsappLink} from '../../shared/cell-leader.ts';

/** Sala Kids no Vinha Equipe: crianças presentes por sala e "Chamar responsável" (aviso no app da família). */
export default function KidsBoard({org, unit}: {org: string; unit: Unit}) {
  const pad = usePad(),
    printer = usePrinter(),
    [printing, setPrinting] = useState('');
  async function reprint(id: string, name: string) {
    setPrinting(id);
    setNotice(null);
    try {
      await printKids(org, unit.id, id);
      setNotice({tone: 'ok', text: 'Etiqueta de ' + name.split(' ')[0] + ' enviada para a impressora.'});
    } catch (e) {
      setNotice({tone: 'warn', text: printError(e)});
    } finally {
      setPrinting('');
    }
  }
  const [page, setPage] = useState<KidsOperationsPage | null>(null),
    [picked, setPicked] = useState(''),
    [calls, setCalls] = useState<KidsCall[]>([]),
    [tags, setTags] = useState<Record<string, number>>({}),
    [hasProjector, setHasProjector] = useState(false),
    [projector, setProjector] = useState(true),
    [screenState, setScreenState] = useState<ProjectorState | null>(null),
    [contacts, setContacts] = useState<KidsContact[] | null>(null),
    [room, setRoom] = useState(''),
    [child, setChild] = useState<{id: string; name: string; room: string; tag?: number | null} | null>(null),
    [reason, setReason] = useState<KidsCallReason>('pickup'),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [notice, setNotice] = useState<{tone: 'ok' | 'warn'; text: string} | null>(null),
    [error, setError] = useState(''),
    [birthdays, setBirthdays] = useState<Record<string, number>>({});
  // Aniversariantes da semana: a equipe vê o selo no cartão da criança (consulta leve, uma vez por sala aberta).
  useEffect(() => {
    if (!supabase) return;
    void supabase.rpc('kids_insights', {p_org: org, p_unit: unit.id, p_kind: 'birthdays'}).then((r) => {
      const items = (r.data as {items?: {profileId: string; in: number}[]} | null)?.items;
      if (!r.error && Array.isArray(items)) setBirthdays(Object.fromEntries(items.map((b) => [b.profileId, b.in])));
    });
  }, [org, unit.id]);
  const load = useCallback(async () => {
    try {
      const p = await kidsPage(org, unit.id, picked || undefined);
      // A sessão escolhida foi encerrada em outro aparelho: volta para a que estiver aberta.
      if (picked && !p.sessions.some((s) => s.id === picked && s.status === 'open')) return setPicked('');
      setPage(p);
      setError('');
      if (p.sessionId && supabase) {
        const r = await supabase.rpc('kids_call', {p_org: org, p_unit: unit.id, p_action: 'list', p_data: {session: p.sessionId}});
        if (!r.error) {
          const d = r.data as {items?: KidsCall[]; tags?: Record<string, number>; projector?: boolean; projectorState?: ProjectorState | null};
          setCalls(d.items || []);
          setTags(d.tags || {});
          setHasProjector(!!d.projector);
          setScreenState(d.projectorState || null);
        }
      }
    } catch (e) {
      setError((e as Error).message || 'Não foi possível carregar a sala.');
    } finally {
      setLoading(false);
    }
  }, [org, unit.id, picked]);
  useEffect(() => {
    // Atualiza a cada 15 s só com o app na frente; ao voltar, atualiza na hora.
    void load();
    let t = setInterval(() => void load(), 15000);
    const sub = AppState.addEventListener('change', (st) => {
      clearInterval(t);
      if (st === 'active') {
        void load();
        t = setInterval(() => void load(), 15000);
      }
    });
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [load]);
  // Telefones só dos responsáveis autorizados e só com a criança presente; cada consulta fica registrada.
  const chosen = child?.id;
  useEffect(() => {
    setContacts(null);
    if (!chosen || !supabase) return;
    let live = true;
    void supabase.rpc('kids_call', {p_org: org, p_unit: unit.id, p_action: 'contacts', p_data: {attendance: chosen}}).then((r) => {
      if (live) setContacts(r.error ? [] : (r.data as {items?: KidsContact[]}).items || []);
    });
    return () => {
      live = false;
    };
  }, [org, unit.id, chosen]);
  async function open(link: string) {
    try {
      await Linking.openURL(link);
    } catch {
      setNotice({tone: 'warn', text: 'Este aparelho não conseguiu abrir o WhatsApp ou o telefone.'});
    }
  }
  async function send() {
    if (!child || !supabase || busy) return;
    setBusy(true);
    setNotice(null);
    const r = await supabase.rpc('kids_call', {
      p_org: org,
      p_unit: unit.id,
      p_action: 'call',
      p_data: {id: randomUUID(), attendance: child.id, reason, message: message.trim(), projector: hasProjector && projector},
    });
    setBusy(false);
    if (r.error) {
      setNotice({
        tone: 'warn',
        text: /recent/.test(r.error.message)
          ? 'Esta família já foi chamada há pouco. Aguarde a resposta.'
          : /denied/.test(r.error.message)
            ? 'Você não está na equipe desta sala.'
            : 'Não foi possível chamar agora. Tente de novo.',
      });
      return;
    }
    setNotice({tone: 'ok', text: 'Chamado enviado para a família de ' + child.name.split(' ')[0] + '. A resposta aparece no cartão da criança.'});
    setChild(null);
    setMessage('');
    void load();
    // O Holyrics responde em poucos segundos: mostra logo se apareceu no telão.
    if (hasProjector && projector) setTimeout(() => void load(), 5000);
  }
  const groups = page?.groups || [],
    kids = (page?.items || []).filter((k) => k.status === 'present' && (!room || k.groupId === room)),
    session = page?.sessions.find((s) => s.id === page.sessionId && s.status === 'open');
  return (
    <ScrollView
      contentContainerStyle={pad}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={false} onRefresh={() => void load()} colors={[colors.brand]} />}
    >
      {/* Falha de uma atualização automática avisa, mas não some com as crianças já carregadas. */}
      {!!error && <Notice tone="danger" text={error} retry={() => void load()} />}
      {loading ? (
        <Loading label="Buscando as salas…" />
      ) : !page ? null : !session ? (
        <Empty icon="happy-outline" title="Nenhuma sessão aberta agora" text="Quando a sessão abrir, as crianças de cada sala aparecem aqui." />
      ) : (
        <>
          <SessionPicker page={page} onPick={setPicked} />
          <View style={{gap: 2}}>
            <Text style={ui.h2}>{session.name}</Text>
            <Text style={ui.copy}>{page.items.length === 1 ? '1 criança presente' : page.items.length + ' crianças presentes'}</Text>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap: 8}}>
            {[{id: '', room: 'Todas as salas', occupied: page.items.length}, ...groups].map((g) => (
              <Chip key={g.id || 'all'} on={room === g.id} label={g.room + ' · ' + g.occupied} onPress={() => setRoom(g.id)} />
            ))}
          </ScrollView>
          {!!notice && <Notice tone={notice.tone} text={notice.text} />}
          {child && (
            <View style={[ui.card, {borderColor: colors.gold, borderWidth: 2}]}>
              <Text style={ui.h2}>Chamar o responsável de {child.name.split(' ')[0]}</Text>
              <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
                {kidsCallReasons.map(([k, label]) => (
                  <Chip key={k} role="radio" on={reason === k} label={label} onPress={() => setReason(k)} />
                ))}
              </View>
              <TextInput
                accessibilityLabel="Recado curto (opcional)"
                placeholder="Recado curto (opcional)"
                placeholderTextColor={colors.muted}
                maxLength={200}
                value={message}
                onChangeText={setMessage}
                style={ui.input}
              />
              {hasProjector && (
                <Check
                  on={projector}
                  label={`Mostrar no telão: “responsável pela criança nº ${tags[child.id] || child.tag || '?'}”`}
                  onPress={() => setProjector(!projector)}
                />
              )}
              {hasProjector && projector && screenFailed(screenState) && (
                <Notice
                  tone="warn"
                  text={'Último aviso: ' + screenText(screenState!).toLowerCase().replace('holyrics', 'Holyrics') + '. Use também o WhatsApp ou a ligação.'}
                />
              )}
              <Primary
                label={hasProjector && projector ? 'Chamar no app e no telão' : 'Chamar no aplicativo'}
                icon="notifications-outline"
                busy={busy}
                onPress={() => void send()}
              />
              {!contacts ? (
                <Text style={ui.copy}>Buscando os contatos…</Text>
              ) : (
                contacts.map((c, i) => (
                  <View key={i} style={{borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12, gap: 8}}>
                    <View>
                      <Text style={{color: colors.text, fontSize: 16, fontWeight: '700'}}>{c.name}</Text>
                      <Text style={ui.copy}>
                        {[c.relationship, c.brought && 'trouxe hoje', c.app ? 'usa o app' : 'não usa o app'].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    {whatsappLink(c.phone) ? (
                      <View style={{flexDirection: 'row', gap: 8}}>
                        <View style={{flex: 1}}>
                          <Ghost
                            label="WhatsApp"
                            icon="logo-whatsapp"
                            onPress={() => void open(whatsappLink(c.phone, callMessage(c.name, child.name, child.room, unit.name)))}
                          />
                        </View>
                        <View style={{flex: 1}}>
                          <Ghost label="Ligar" icon="call-outline" onPress={() => void open('tel:' + c.phone.replace(/[^\d+]/g, ''))} />
                        </View>
                      </View>
                    ) : (
                      <Text style={ui.copy}>Sem telefone no cadastro.</Text>
                    )}
                  </View>
                ))
              )}
              <Ghost label="Cancelar" onPress={() => setChild(null)} />
            </View>
          )}
          {!kids.length && <Empty icon="happy-outline" title={room ? 'Nenhuma criança nesta sala' : 'Nenhuma criança presente agora'} />}
          {kids.map((k) => {
            const last = calls.find((c) => c.attendance === k.id),
              g = groups.find((x) => x.id === k.groupId);
            return (
              <View key={k.id} style={[ui.card, {flexDirection: 'row', alignItems: 'center', gap: 12}]}>
                <KidsChildPhoto org={org} unit={unit.id} profile={k.profileId} name={k.name} />
                <View style={{flex: 1}}>
                  <Text style={ui.h2}>
                    {tags[k.id] || k.tag ? 'nº ' + (tags[k.id] || k.tag) + ' · ' : ''}
                    {k.name}
                  </Text>
                  {k.review && <Text style={{color: colors.warn, fontWeight: '800', fontSize: 13}}>Cadastro a conferir pela secretaria</Text>}
                  {birthdays[k.profileId] !== undefined && (
                    <Text style={{color: colors.goldDeep, fontWeight: '800', fontSize: 13}}>
                      <Icon name="gift-outline" size={14} color={colors.goldDeep} />{' '}
                      {birthdays[k.profileId] === 0
                        ? 'Aniversário hoje'
                        : 'Aniversário em ' + birthdays[k.profileId] + (birthdays[k.profileId] === 1 ? ' dia' : ' dias')}
                    </Text>
                  )}
                  <Text style={ui.copy}>
                    {g?.room || 'Sala'} · desde {new Date(k.inAt).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit'})}
                  </Text>
                  {last && <Text style={[ui.copy, {color: last.answer ? colors.ok : colors.warn, fontWeight: '700'}]}>{kidsCallAnswer(last)}</Text>}
                  {last?.screen && !last.answer && (
                    <Text style={[ui.copy, screenFailed(last.screen) && {color: colors.danger}]}>{screenText(last.screen)}</Text>
                  )}
                </View>
                {canPrint && printer && page.canReceive && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={'Imprimir etiqueta de ' + k.name}
                    accessibilityState={{disabled: !!printing, busy: printing === k.id}}
                    disabled={!!printing}
                    onPress={() => void reprint(k.id, k.name)}
                    style={{width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: printing === k.id ? 0.4 : 1}}
                  >
                    <Icon name="print-outline" />
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={'Chamar responsável de ' + k.name}
                  onPress={() => {
                    setNotice(null);
                    setChild({id: k.id, name: k.name, room: g?.room || '', tag: k.tag ? Number(k.tag) : null});
                  }}
                  style={[ui.chip, {borderColor: colors.brand}]}
                >
                  <Text style={{color: colors.brand, fontWeight: '800'}}>Chamar</Text>
                </Pressable>
              </View>
            );
          })}
        </>
      )}
    </ScrollView>
  );
}
