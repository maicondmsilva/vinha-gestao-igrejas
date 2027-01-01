import {useCallback, useEffect, useMemo, useState, type ReactNode} from 'react';
import {Alert, Pressable, RefreshControl, ScrollView, Share, Text, TextInput, View} from 'react-native';
import {CameraView, useCameraPermissions} from 'expo-camera';
import {getRandomBytes, randomUUID} from 'expo-crypto';
import QRCode from 'qrcode';
import {supabase} from './supabase';
import {kidsPage, kidsSessionState} from './kids';
import {Check, Chip, Empty, Ghost, Loading, Notice, Primary, usePad} from './parts';
import {colors, ui} from './theme';
import type {Unit} from './api';
import type {KidsOperationsPage} from '../../shared/contract/kids.ts';
import {
  ageLabel,
  ageMonths,
  birthMask,
  birthToIso,
  kidsPassCode,
  kidsRelationships,
  receiptCode,
  receptionError,
  roomAgeNote,
  suggestRoom,
} from '../../shared/kids-reception.ts';
import KidsPassFlow from './KidsPassFlow';
import KidsChildPhoto from './KidsChildPhoto';
import {KidsPrintCard} from './KidsPrinter';
import {usePrinter} from './printer';

/** Entrada que acabou de ser registrada. `code` só na entrada sem reserva: com reserva, o QR já está no app da família. */
export type Admitted = {attendance: string; child: string; code?: string};

/** QR Code desenhado com quadradinhos (sem biblioteca gráfica). */
function Qr({value, size = 220}: {value: string; size?: number}) {
  const matrix = useMemo(() => {
    const q = QRCode.create(value, {errorCorrectionLevel: 'M'});
    const n = q.modules.size,
      rows: boolean[][] = [];
    for (let y = 0; y < n; y++) rows.push(Array.from({length: n}, (_, x) => !!q.modules.get(x, y)));
    return rows;
  }, [value]);
  const cell = Math.floor(size / (matrix.length + 4));
  return (
    <View accessibilityLabel="QR Code do comprovante" style={{padding: cell * 2, backgroundColor: '#fff', alignSelf: 'center', borderRadius: 12}}>
      {matrix.map((row, y) => (
        <View key={y} style={{flexDirection: 'row'}}>
          {row.map((on, x) => (
            <View key={x} style={{width: cell, height: cell, backgroundColor: on ? colors.brandDark : '#fff'}} />
          ))}
        </View>
      ))}
    </View>
  );
}
/** Sessões abertas ao mesmo tempo na igreja (ex.: dois cultos): escolhe em qual trabalhar. */
export function SessionPicker({page, onPick}: {page: KidsOperationsPage; onPick: (id: string) => void}) {
  const open = page.sessions.filter((s) => s.status === 'open');
  if (open.length < 2) return null;
  return (
    <View style={{gap: 8}}>
      <Text style={ui.label}>Sessão</Text>
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
        {open.map((s) => (
          <Chip key={s.id} role="radio" on={page.sessionId === s.id} label={s.name} onPress={() => onPick(s.id)} />
        ))}
      </View>
    </View>
  );
}

const hour = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit'});

type Guardian = {id: string; name: string; relationship?: string; arrived?: boolean};
type Child = {id: string; name: string; birthDate: string | null; guardians: Guardian[]};
type Present = KidsOperationsPage['items'][number];
type Step = {kind: 'list'} | {kind: 'in'; child: Child; guardian?: string} | {kind: 'out'; child: Present} | {kind: 'new'; name: string};

/** Vinha Equipe › Recepção Kids: uma busca só para entrada e saída, leitura do QR Code e cadastro na hora. */
export default function KidsReception({org, unit, openKiosk, openPrinter}: {org: string; unit: Unit; openKiosk: () => void; openPrinter: () => void}) {
  const pad = usePad(),
    printer = usePrinter();
  const [admitted, setAdmitted] = useState<Admitted | null>(null);
  const [page, setPage] = useState<KidsOperationsPage | null>(null),
    [picked, setPicked] = useState(''),
    [step, setStep] = useState<Step>({kind: 'list'}),
    [q, setQ] = useState(''),
    [found, setFound] = useState<Child[] | null>(null),
    [more, setMore] = useState(false),
    [loadError, setLoadError] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const p = await kidsPage(org, unit.id, picked || undefined);
      // A sessão escolhida foi encerrada em outro aparelho: volta para a que estiver aberta.
      if (picked && !p.sessions.some((s) => s.id === picked && s.status === 'open')) return setPicked('');
      setPage(p);
      setLoadError('');
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [org, unit.id, picked]);
  useEffect(() => {
    void load();
  }, [load]);
  const session = page?.sessions.find((s) => s.id === page.sessionId && s.status === 'open');
  // Mesma janela do banco: abre a qualquer momento nas 24 horas antes do início.
  const soon = page?.sessions
    .filter((s) => s.status === 'draft' && Date.parse(s.startsAt) <= Date.now() + 24 * 3600000 && Date.parse(s.endsAt) > Date.now())
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const term = q.trim();
  useEffect(() => {
    let live = true;
    setFound(null);
    if (term.length < 2 || !supabase || !session) return;
    const t = setTimeout(() => {
      void supabase!.rpc('kids_admission_choices', {p_organization: org, p_unit: unit.id, p_session: session.id, p_search: term}).then((r) => {
        if (!live) return;
        if (r.error) setError('Não foi possível buscar agora. Confira a internet e tente de novo.');
        else setFound((r.data as {items?: Child[]})?.items || []);
      });
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [term, org, unit.id, session?.id, session]);
  async function change(target: {id: string; version: number; name: string}, status: 'open' | 'closed', releasePresent = false) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await kidsSessionState(org, unit.id, target, status, releasePresent);
      setNotice(status === 'open' ? target.name + ' está aberta. Já pode receber as crianças.' : target.name + ' foi encerrada.');
      if (status === 'closed' || picked === target.id) setPicked('');
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const go = (next: Step) => {
    setError('');
    setNotice('');
    setStep(next);
  };
  const finished = (m: string, a?: Admitted) => {
    setAdmitted(a || null);
    setError('');
    setNotice(m);
    setStep({kind: 'list'});
    setQ('');
    void load();
  };
  const failed = (m: string) => {
    setNotice('');
    setError(m);
  };
  const inside = page?.items.filter((i) => i.status === 'present') || [],
    shown = inside.filter((i) => !term || fold(i.name).includes(fold(term))),
    unstaffed = page?.groups.filter((g) => g.staffCount < g.minStaff) || [];
  return (
    <ScrollView
      contentContainerStyle={pad}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={false} onRefresh={() => void load()} colors={[colors.brand]} />}
    >
      {!!loadError && <Notice tone="danger" text={loadError} retry={() => void load()} />}
      {!!error && <Notice tone="danger" text={error} />}
      {!!notice && <Notice tone="ok" text={notice} />}
      {admitted && step.kind === 'list' && (
        <>
          {!!admitted.code && <Receipt code={admitted.code} child={admitted.child} close={() => setAdmitted(null)} />}
          <KidsPrintCard key={admitted.attendance} org={org} unit={unit.id} {...admitted} />
        </>
      )}
      {!page ? (
        !loadError && <Loading label="Buscando a sessão…" />
      ) : !session ? (
        <Empty
          icon="time-outline"
          title={soon ? soon.name : 'Nenhuma sessão para hoje'}
          text={
            soon
              ? `Começa às ${hour(soon.startsAt)}. Ela abre sozinha 30 minutos antes, ou abra agora.`
              : 'Crie uma data em Configurar. A sessão abre sozinha 30 minutos antes do início.'
          }
        >
          {soon && page.canReceive && (
            <Primary label="Abrir e receber crianças" icon="lock-open-outline" busy={busy} onPress={() => void change(soon, 'open')} />
          )}
          <Ghost label="Atualizar" icon="refresh" onPress={() => void load()} />
        </Empty>
      ) : !page.canReceive ? (
        <Empty icon="people-outline" title="Você está na equipe das salas" text="Use a aba Salas para ver as crianças e chamar os responsáveis." />
      ) : step.kind === 'in' ? (
        <CheckIn
          key={step.child.id}
          org={org}
          unit={unit.id}
          page={page}
          child={step.child}
          first={step.guardian}
          startsAt={session.startsAt}
          done={finished}
          fail={failed}
          back={() => go({kind: 'list'})}
        />
      ) : step.kind === 'out' ? (
        <CheckOut key={step.child.id} org={org} unit={unit.id} page={page} child={step.child} done={finished} fail={failed} back={() => go({kind: 'list'})} />
      ) : step.kind === 'new' ? (
        <NewChild
          org={org}
          unit={unit.id}
          name={step.name}
          fail={failed}
          back={() => go({kind: 'list'})}
          done={(child, guardian) => go({kind: 'in', child, guardian})}
        />
      ) : (
        <>
          <SessionPicker page={page} onPick={setPicked} />
          <View style={{flexDirection: 'row', alignItems: 'center', gap: 14}}>
            <View style={{flex: 1, gap: 2}}>
              <Text style={ui.h2}>{session.name}</Text>
              <Text style={ui.copy}>
                Das {hour(session.startsAt)} às {hour(session.endsAt)}
              </Text>
            </View>
            <View style={{alignItems: 'center', backgroundColor: colors.brandSoft, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 8}}>
              <Text style={{color: colors.brandDark, fontSize: 24, fontWeight: '800'}}>{inside.length}</Text>
              <Text style={[ui.copy, {fontSize: 13}]}>{inside.length === 1 ? 'presente' : 'presentes'}</Text>
            </View>
          </View>
          <KidsPassFlow key={session.id} org={org} unit={unit.id} done={finished} fail={failed} />
          <TextInput
            accessibilityLabel="Nome da criança, para entrada ou saída"
            style={ui.input}
            placeholder="Ou busque pelo nome da criança"
            placeholderTextColor={colors.muted}
            value={q}
            onChangeText={setQ}
            maxLength={80}
            autoCorrect={false}
          />
          {term.length >= 2 && (
            <View style={{gap: 4}}>
              <Text style={ui.label}>Registrar entrada</Text>
              {!found && <Text style={ui.copy}>Buscando…</Text>}
              {found?.map((c) => (
                <Row
                  key={c.id}
                  name={c.name}
                  detail={ageLabel(ageMonths(c.birthDate)) || 'Idade não informada'}
                  action="Entrada"
                  photo={<KidsChildPhoto org={org} unit={unit.id} profile={c.id} name={c.name} />}
                  onPress={() => go({kind: 'in', child: c})}
                />
              ))}
              {found?.length === 0 && <Text style={ui.copy}>{shown.length ? 'Esta criança já está na sala.' : 'Ninguém com esse nome.'}</Text>}
            </View>
          )}
          <Ghost label="Cadastrar criança nova" icon="person-add-outline" onPress={() => go({kind: 'new', name: /\d/.test(term) ? '' : term})} />
          {(!term || !!shown.length) && (
            <View style={{gap: 4}}>
              <Text style={ui.label}>Na sala agora</Text>
              {!shown.length && <Text style={ui.copy}>Nenhuma criança entrou ainda.</Text>}
              {shown.map((i) => (
                <Row
                  key={i.id}
                  name={(i.tag ? 'nº ' + i.tag + ' · ' : '') + i.name}
                  detail={(page.groups.find((g) => g.id === i.groupId)?.room || 'Sala') + (i.hold ? ' · saída protegida' : '')}
                  action="Saída"
                  photo={<KidsChildPhoto org={org} unit={unit.id} profile={i.profileId} name={i.name} />}
                  onPress={() => go({kind: 'out', child: i})}
                />
              ))}
            </View>
          )}
          {!!unstaffed.length && (
            <Text style={[ui.copy, {color: colors.warn}]}>
              Equipe incompleta em {unstaffed.map((g) => g.room).join(', ')}. As entradas continuam liberadas.
            </Text>
          )}
          <Ghost label={more ? 'Menos opções' : 'Mais opções'} icon={more ? 'chevron-up' : 'chevron-down'} onPress={() => setMore(!more)} />
          {more && (
            <View style={{gap: 10}}>
              <Ghost label={printer ? 'Impressora: ' + printer.name : 'Impressora de etiquetas'} icon="print-outline" onPress={openPrinter} />
              <Ghost label="Usar como totem de entrada" icon="tablet-portrait-outline" onPress={openKiosk} />
              {page.canSupervise && (
                <Ghost
                  label={busy ? 'Encerrando…' : 'Encerrar sessão'}
                  icon="lock-closed-outline"
                  color={colors.warn}
                  disabled={busy}
                  onPress={() =>
                    Alert.alert(
                      'Encerrar ' + session.name + '?',
                      inside.length
                        ? `${inside.length === 1 ? 'Uma criança está' : inside.length + ' crianças estão'} sem saída registrada. Encerre só se todas já foram embora: a saída fica no histórico como não conferida.`
                        : 'As entradas e saídas ficam no histórico.',
                      [
                        {text: 'Cancelar', style: 'cancel'},
                        {
                          text: inside.length ? 'Todas saíram, encerrar' : 'Encerrar',
                          style: 'destructive',
                          onPress: () => void change(session, 'closed', !!inside.length),
                        },
                      ],
                    )
                  }
                />
              )}
            </View>
          )}
        </>
      )}
    </ScrollView>
  );
}

const fold = (v: string) =>
  v
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

function Row({name, detail, action, photo, onPress}: {name: string; detail: string; action: 'Entrada' | 'Saída'; photo: ReactNode; onPress: () => void}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${action} de ${name}, ${detail}`}
      onPress={onPress}
      style={({pressed}) => [
        {flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line},
        pressed && {opacity: 0.6},
      ]}
    >
      {photo}
      <View style={{flex: 1}}>
        <Text style={ui.h2}>{name}</Text>
        <Text style={ui.copy}>{detail}</Text>
      </View>
      <View style={[ui.chip, {borderColor: action === 'Entrada' ? colors.brand : colors.warn}]}>
        <Text style={{color: action === 'Entrada' ? colors.brand : colors.warn, fontWeight: '800'}}>{action}</Text>
      </View>
    </Pressable>
  );
}

function Receipt({code, child, close}: {code: string; child: string; close: () => void}) {
  return (
    <View style={[ui.card, {borderColor: colors.gold, borderWidth: 2, gap: 12}]}>
      <Text style={ui.h2}>Comprovante de {child.split(' ')[0]}</Text>
      <Text style={ui.copy}>O responsável fotografa o QR Code ou recebe pelo WhatsApp. Na saída, basta ler o código.</Text>
      <Qr value={code} />
      <Primary
        label="Enviar comprovante"
        icon="share-social-outline"
        onPress={() => void Share.share({message: `Comprovante Kids de ${child}. Mostre na saída:\n${code}`})}
      />
      <Ghost label="Próxima criança" onPress={close} />
    </View>
  );
}

function CheckIn({
  org,
  unit,
  page,
  child,
  first,
  startsAt,
  done,
  fail,
  back,
}: {
  org: string;
  unit: string;
  page: KidsOperationsPage;
  child: Child;
  first?: string;
  startsAt: string;
  done: (m: string, a?: Admitted) => void;
  fail: (m: string) => void;
  back: () => void;
}) {
  const [adults, setAdults] = useState(child.guardians),
    [guardian, setGuardian] = useState(first || (child.guardians.length === 1 ? child.guardians[0]!.id : '')),
    [group, setGroup] = useState(() => suggestRoom(page.groups, child.birthDate, startsAt)),
    [other, setOther] = useState(!child.guardians.length),
    [busy, setBusy] = useState(false);
  async function save() {
    if (!guardian || !group || !supabase) return;
    setBusy(true);
    fail('');
    const code = receiptCode(getRandomBytes(32)),
      attendance = randomUUID();
    const r = await supabase.rpc('kids_operations_save', {
      p_organization: org,
      p_unit: unit,
      p_request: randomUUID(),
      p_action: 'checkin',
      p_id: attendance,
      p_version: 0,
      p_data: {sessionId: page.sessionId, groupId: group, profileId: child.id, guardianId: guardian, identityConfirmed: true, receiptSecret: code},
    });
    setBusy(false);
    if (r.error) return fail(receptionError(r.error.message));
    done(child.name.split(' ')[0] + ' entrou na ' + (page.groups.find((g) => g.id === group)?.room || 'sala') + '.', {attendance, child: child.name, code});
  }
  const note = roomAgeNote(
    page.groups.find((g) => g.id === group),
    child.birthDate,
    startsAt,
  );
  return (
    <View style={[ui.card, {gap: 14}]}>
      <View style={{flexDirection: 'row', gap: 14, alignItems: 'center'}}>
        <KidsChildPhoto org={org} unit={unit} profile={child.id} name={child.name} size={64} />
        <View style={{flex: 1}}>
          <Text style={ui.h2}>{child.name}</Text>
          <Text style={ui.copy}>{ageLabel(ageMonths(child.birthDate)) || 'Idade não informada'}</Text>
        </View>
      </View>
      <Text style={ui.label}>Quem trouxe</Text>
      {adults.map((g) => (
        <Check key={g.id} on={guardian === g.id} label={g.name} onPress={() => setGuardian(g.id)} />
      ))}
      {other ? (
        <NewGuardian
          org={org}
          unit={unit}
          profile={child.id}
          fail={fail}
          done={(g) => {
            setAdults((l) => [...l.filter((x) => x.id !== g.id), g]);
            setGuardian(g.id);
            setOther(false);
          }}
          cancel={adults.length ? () => setOther(false) : undefined}
        />
      ) : (
        <Ghost label="Outra pessoa trouxe" icon="person-add-outline" onPress={() => setOther(true)} />
      )}
      <Text style={ui.label}>Sala</Text>
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
        {page.groups.map((g) => (
          <Chip key={g.id} role="radio" on={group === g.id} label={`${g.room} · ${g.className} (${g.occupied}/${g.capacity})`} onPress={() => setGroup(g.id)} />
        ))}
      </View>
      {!!note && <Text style={[ui.copy, {color: colors.warn}]}>{note}</Text>}
      {!other && <Primary label="Confirmar entrada" icon="checkmark-circle-outline" busy={busy} disabled={!guardian || !group} onPress={() => void save()} />}
      <Ghost label="Voltar" onPress={back} />
    </View>
  );
}

function CheckOut({
  org,
  unit,
  page,
  child,
  done,
  fail,
  back,
}: {
  org: string;
  unit: string;
  page: KidsOperationsPage;
  child: Present;
  done: (m: string) => void;
  fail: (m: string) => void;
  back: () => void;
}) {
  const [version, setVersion] = useState(child.version),
    [guardians, setGuardians] = useState<Guardian[] | null>(null),
    [guardian, setGuardian] = useState(''),
    [other, setOther] = useState(false),
    [scanning, setScanning] = useState(false),
    [moving, setMoving] = useState(false),
    [busy, setBusy] = useState(false),
    [permission, requestPermission] = useCameraPermissions();
  useEffect(() => {
    let live = true;
    if (!supabase) return;
    void supabase.rpc('kids_pickup_guardians', {p_org: org, p_unit: unit, p_attendance: child.id}).then((r) => {
      if (!live) return;
      const list = r.error ? [] : (r.data as {items?: Guardian[]})?.items || [];
      if (r.error) fail(receptionError(r.error.message));
      setGuardians(list);
      setGuardian(list.find((g) => g.arrived)?.id || '');
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [child.id, org, unit]);
  async function send(action: 'checkout' | 'transfer', data: Record<string, unknown>, ok: string) {
    if (!supabase || busy) return;
    setBusy(true);
    fail('');
    const r = await supabase.rpc('kids_operations_save', {
      p_organization: org,
      p_unit: unit,
      p_request: randomUUID(),
      p_action: action,
      p_id: child.id,
      p_version: version,
      p_data: data,
    });
    setBusy(false);
    if (r.error) return fail(receptionError(r.error.message));
    const d = r.data as {ok?: boolean; version?: number};
    if (d.ok === false) {
      setVersion(d.version || version + 1);
      return fail('Este QR Code é de outra criança. Leia de novo ou use “Sem comprovante”.');
    }
    done(ok);
  }
  const first = child.name.split(' ')[0],
    leave = (proof: Record<string, unknown>) =>
      void send(
        'checkout',
        {guardianId: guardian, identityConfirmed: true, ...proof},
        first + ' saiu com ' + (guardians?.find((g) => g.id === guardian)?.name || 'o responsável') + '.',
      );
  if (scanning)
    return (
      <View style={{height: 380, borderRadius: 16, overflow: 'hidden', gap: 8}}>
        {permission?.granted ? (
          <CameraView
            style={{flex: 1}}
            facing="back"
            barcodeScannerSettings={{barcodeTypes: ['qr']}}
            onBarcodeScanned={(s) => {
              const code = kidsPassCode(s.data || '');
              if (!code || busy) return;
              setScanning(false);
              leave({receiptSecret: code});
            }}
          />
        ) : (
          <Primary label="Permitir a câmera" icon="camera-outline" onPress={() => void requestPermission()} />
        )}
        <Ghost label="Cancelar leitura" onPress={() => setScanning(false)} />
      </View>
    );
  return (
    <View style={[ui.card, {gap: 14}]}>
      <View style={{flexDirection: 'row', gap: 14, alignItems: 'center'}}>
        <KidsChildPhoto org={org} unit={unit} profile={child.profileId} name={child.name} size={64} />
        <View style={{flex: 1}}>
          <Text style={ui.h2}>{child.name}</Text>
          <Text style={ui.copy}>
            {page.groups.find((g) => g.id === child.groupId)?.room || 'Sala'}
            {child.tag ? ' · nº ' + child.tag : ''}
          </Text>
        </View>
      </View>
      {child.hold && <Notice tone="warn" text="A coordenação protegeu a saída desta criança. Chame a coordenação." />}
      <Text style={ui.label}>Quem está buscando</Text>
      {!guardians && <Text style={ui.copy}>Buscando os responsáveis autorizados…</Text>}
      {guardians?.length === 0 && <Text style={ui.copy}>Nenhum responsável autorizado no cadastro. Chame a coordenação.</Text>}
      {guardians?.map((g) => (
        <Check
          key={g.id}
          on={guardian === g.id}
          label={g.name + (g.relationship ? ' · ' + g.relationship : '') + (g.arrived ? ' (trouxe)' : '')}
          onPress={() => setGuardian(g.id)}
        />
      ))}
      {page.canSupervise &&
        (other ? (
          <NewGuardian
            org={org}
            unit={unit}
            profile={child.profileId}
            fail={fail}
            done={(g) => {
              setGuardians((l) => [...(l || []).filter((x) => x.id !== g.id), g]);
              setGuardian(g.id);
              setOther(false);
            }}
            cancel={() => setOther(false)}
          />
        ) : (
          <Ghost label="Outra pessoa veio buscar" icon="person-add-outline" onPress={() => setOther(true)} />
        ))}
      {!other && (
        <>
          <Primary label="Ler comprovante e liberar" icon="qr-code-outline" busy={busy} disabled={!guardian || child.hold} onPress={() => setScanning(true)} />
          <Ghost
            label="Sem comprovante"
            icon="person-circle-outline"
            disabled={!guardian || busy || child.hold}
            onPress={() =>
              Alert.alert(
                'Liberar ' + first + ' sem comprovante?',
                'Confira o rosto ou o documento de ' +
                  (guardians?.find((g) => g.id === guardian)?.name || 'quem está buscando') +
                  '. A saída fica registrada no seu nome.',
                [
                  {text: 'Cancelar', style: 'cancel'},
                  {text: 'Conferi, liberar', onPress: () => leave({withoutReceipt: true})},
                ],
              )
            }
          />
        </>
      )}
      {page.groups.length > 1 && !moving && <Ghost label="Trocar de sala" icon="swap-horizontal-outline" onPress={() => setMoving(true)} />}
      {moving && (
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
          {page.groups
            .filter((g) => g.id !== child.groupId)
            .map((g) => (
              <Chip
                key={g.id}
                on={false}
                label={`${g.room} (${g.occupied}/${g.capacity})`}
                onPress={() => void send('transfer', {targetGroupId: g.id, reason: ''}, first + ' foi para ' + g.room + '.')}
              />
            ))}
        </View>
      )}
      <Ghost label="Voltar" onPress={back} />
    </View>
  );
}

/** Pede ao banco o cadastro rápido; devolve a criança e o adulto já autorizados. */
async function quick(org: string, unit: string, data: Record<string, string>) {
  if (!supabase) throw Error('Sem conexão.');
  const r = await supabase.rpc('kids_quick_child', {p_org: org, p_unit: unit, p_request: randomUUID(), p_data: data});
  if (r.error) throw Error(receptionError(r.error.message));
  return r.data as {profileId: string; guardianId: string};
}

function GuardianFields({
  value,
  set,
}: {
  value: {name: string; phone: string; relationship: string};
  set: (v: {name: string; phone: string; relationship: string}) => void;
}) {
  return (
    <>
      <TextInput
        accessibilityLabel="Nome do responsável"
        style={ui.input}
        placeholder="Nome do responsável"
        placeholderTextColor={colors.muted}
        value={value.name}
        onChangeText={(name) => set({...value, name})}
        maxLength={160}
        autoCapitalize="words"
      />
      <TextInput
        accessibilityLabel="Telefone com DDD"
        style={ui.input}
        placeholder="Telefone com DDD"
        placeholderTextColor={colors.muted}
        value={value.phone}
        onChangeText={(phone) => set({...value, phone})}
        keyboardType="phone-pad"
        maxLength={20}
      />
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
        {kidsRelationships.map((r) => (
          <Chip key={r} role="radio" on={value.relationship === r} label={r} onPress={() => set({...value, relationship: r})} />
        ))}
      </View>
    </>
  );
}
const noGuardian = {name: '', phone: '', relationship: 'Mãe'};
const guardianReady = (g: typeof noGuardian) => g.name.trim().length > 1 && g.phone.replace(/\D/g, '').length >= 10;

function NewGuardian({
  org,
  unit,
  profile,
  done,
  fail,
  cancel,
}: {
  org: string;
  unit: string;
  profile: string;
  done: (g: Guardian) => void;
  fail: (m: string) => void;
  cancel?: () => void;
}) {
  const [g, setG] = useState({...noGuardian, relationship: 'Responsável'}),
    [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    fail('');
    try {
      const r = await quick(org, unit, {profileId: profile, guardianName: g.name.trim(), phone: g.phone.trim(), relationship: g.relationship});
      done({id: r.guardianId, name: g.name.trim(), relationship: g.relationship});
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{gap: 10}}>
      <Text style={ui.copy}>A autorização desta pessoa vale só para hoje.</Text>
      <GuardianFields value={g} set={setG} />
      <Primary label="Incluir responsável" busy={busy} disabled={!guardianReady(g)} onPress={() => void save()} />
      {cancel && <Ghost label="Cancelar" onPress={cancel} />}
    </View>
  );
}

function NewChild({
  org,
  unit,
  name: typed,
  done,
  fail,
  back,
}: {
  org: string;
  unit: string;
  name: string;
  done: (child: Child, guardian: string) => void;
  fail: (m: string) => void;
  back: () => void;
}) {
  const [name, setName] = useState(typed),
    [birth, setBirth] = useState(''),
    [care, setCare] = useState(''),
    [g, setG] = useState(noGuardian),
    [busy, setBusy] = useState(false);
  const iso = birthToIso(birth);
  async function save() {
    setBusy(true);
    fail('');
    try {
      const r = await quick(org, unit, {
        childName: name.trim(),
        birthDate: iso,
        guardianName: g.name.trim(),
        phone: g.phone.trim(),
        relationship: g.relationship,
        care: care.trim(),
      });
      done(
        {id: r.profileId, name: name.trim(), birthDate: iso, guardians: [{id: r.guardianId, name: g.name.trim(), relationship: g.relationship}]},
        r.guardianId,
      );
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={[ui.card, {gap: 12}]}>
      <Text style={ui.h2}>Criança nova</Text>
      <TextInput
        accessibilityLabel="Nome da criança"
        style={ui.input}
        placeholder="Nome da criança"
        placeholderTextColor={colors.muted}
        value={name}
        onChangeText={setName}
        maxLength={160}
        autoCapitalize="words"
      />
      <TextInput
        accessibilityLabel="Data de nascimento"
        style={ui.input}
        placeholder="Nascimento (dd/mm/aaaa)"
        placeholderTextColor={colors.muted}
        value={birth}
        onChangeText={(v) => setBirth(birthMask(v))}
        keyboardType="number-pad"
        maxLength={10}
      />
      {birth.length === 10 && !iso && <Text style={[ui.copy, {color: colors.danger}]}>Confira a data de nascimento.</Text>}
      <Text style={ui.label}>Quem trouxe</Text>
      <GuardianFields value={g} set={setG} />
      <TextInput
        accessibilityLabel="Alergias ou cuidados (opcional)"
        style={ui.input}
        placeholder="Alergias ou cuidados (opcional)"
        placeholderTextColor={colors.muted}
        value={care}
        onChangeText={setCare}
        maxLength={1000}
      />
      <Primary
        label="Salvar e escolher a sala"
        icon="arrow-forward"
        busy={busy}
        disabled={name.trim().length < 2 || !iso || !guardianReady(g)}
        onPress={() => void save()}
      />
      <Ghost label="Voltar" onPress={back} />
    </View>
  );
}
