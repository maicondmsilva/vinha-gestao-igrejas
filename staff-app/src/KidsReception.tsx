import {useCallback, useEffect, useMemo, useState} from 'react';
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
import {receiptCode, receptionError} from '../../shared/kids-reception.ts';
import KidsPassFlow from './KidsPassFlow';
import KidsChildPhoto from './KidsChildPhoto';
import {KidsPrintCard} from './KidsPrinter';
import {usePrinter} from './printer';

/** Entrada que acabou de ser registrada. `code` só na entrada sem reserva: com reserva, o QR já está no app da família. */
export type Admitted = {attendance: string; child: string; code?: string};

type Admission = {id: string; name: string; birthDate: string; guardians: {id: string; name: string}[]};
type Guardian = {id: string; name: string; relationship: string; arrived: boolean};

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

/** Vinha Equipe › Recepção Kids: entrada com comprovante (QR) e saída conferindo responsável e comprovante. */
export default function KidsReception({org, unit, openKiosk, openPrinter}: {org: string; unit: Unit; openKiosk: () => void; openPrinter: () => void}) {
  const pad = usePad(),
    printer = usePrinter();
  const [admitted, setAdmitted] = useState<Admitted | null>(null);
  const [page, setPage] = useState<KidsOperationsPage | null>(null),
    [picked, setPicked] = useState(''),
    [mode, setMode] = useState<'in' | 'out'>('in'),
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
  // Mesma janela do banco: dá para abrir desde 2 horas antes do início até o fim.
  const soon = page?.sessions
    .filter((s) => s.status === 'draft' && Date.parse(s.startsAt) <= Date.now() + 2 * 3600000 && Date.parse(s.endsAt) > Date.now())
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  async function change(target: {id: string; version: number; name: string}, status: 'open' | 'closed') {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await kidsSessionState(org, unit.id, target, status);
      setNotice(status === 'open' ? target.name + ' está aberta. Já pode receber as crianças.' : target.name + ' foi encerrada.');
      if (status === 'closed' || picked === target.id) setPicked('');
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const finished = (m: string, a?: Admitted) => {
    setAdmitted(a || null);
    setError('');
    setNotice(m);
    void load();
  };
  const failed = (m: string) => {
    setNotice('');
    setError(m);
  };
  const present = page?.items.filter((i) => i.status === 'present').length || 0;
  return (
    <ScrollView
      contentContainerStyle={pad}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={false} onRefresh={() => void load()} colors={[colors.brand]} />}
    >
      {!!loadError && <Notice tone="danger" text={loadError} retry={() => void load()} />}
      {!!error && <Notice tone="danger" text={error} />}
      {!!notice && <Notice tone="ok" text={notice} />}
      {admitted && <KidsPrintCard key={admitted.attendance} org={org} unit={unit.id} {...admitted} />}
      {!page ? (
        !loadError && <Loading label="Buscando a sessão…" />
      ) : !session ? (
        <Empty
          icon="time-outline"
          title={soon ? soon.name : 'Nenhuma sessão aberta agora'}
          text={
            soon
              ? `Começa às ${hour(soon.startsAt)} e ainda não foi aberta.` + (page.canSupervise ? '' : ' A coordenação abre a sessão.')
              : 'A sessão pode ser aberta a partir de 2 horas antes do início. A coordenação prepara as datas em Configurar ou no painel.'
          }
        >
          {soon && page.canSupervise && <Primary label="Abrir sessão agora" icon="lock-open-outline" busy={busy} onPress={() => void change(soon, 'open')} />}
          <Ghost label="Atualizar" icon="refresh" onPress={() => void load()} />
        </Empty>
      ) : (
        <>
          <SessionPicker page={page} onPick={setPicked} />
          <View style={[ui.card, {flexDirection: 'row', alignItems: 'center', gap: 14}]}>
            <View style={{flex: 1, gap: 2}}>
              <Text style={ui.h2}>{session.name}</Text>
              <Text style={ui.copy}>
                Das {hour(session.startsAt)} às {hour(session.endsAt)}
              </Text>
            </View>
            <View style={{alignItems: 'center'}}>
              <Text style={{color: colors.brand, fontSize: 28, fontWeight: '800'}}>{present}</Text>
              <Text style={[ui.copy, {fontSize: 13}]}>{present === 1 ? 'presente' : 'presentes'}</Text>
            </View>
          </View>
          {!page.canReceive ? (
            <Empty
              icon="people-outline"
              title="Você está na equipe das salas"
              text="Sua função nesta sessão não registra entrada nem saída. Use a aba Salas para ver as crianças e chamar os responsáveis."
            />
          ) : (
            <>
              <KidsPassFlow key={session.id} org={org} unit={unit.id} done={finished} fail={failed} />
              <View style={[ui.card, {gap: 14}]}>
                <Text style={ui.h2}>Sem QR Code da reserva</Text>
                <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
                  {(['in', 'out'] as const).map((m) => (
                    <Chip
                      key={m}
                      role="radio"
                      on={mode === m}
                      label={m === 'in' ? 'Registrar entrada' : 'Registrar saída'}
                      onPress={() => {
                        setMode(m);
                        setNotice('');
                        setError('');
                      }}
                    />
                  ))}
                </View>
                {mode === 'in' ? (
                  <CheckIn key={session.id} org={org} unit={unit.id} page={page} done={finished} fail={failed} />
                ) : (
                  <CheckOut key={session.id} org={org} unit={unit.id} page={page} done={finished} fail={failed} />
                )}
              </View>
              <Ghost label={printer ? 'Impressora: ' + printer.name : 'Impressora de etiquetas'} icon="print-outline" onPress={openPrinter} />
              <Ghost label="Usar como totem de entrada" icon="tablet-portrait-outline" onPress={openKiosk} />
              <Text style={[ui.copy, {fontSize: 14, textAlign: 'center'}]}>No totem, as famílias leem o QR Code sozinhas.</Text>
            </>
          )}
          {page.canSupervise && (
            <Ghost
              label={busy ? 'Encerrando…' : 'Encerrar sessão'}
              icon="lock-closed-outline"
              color={colors.warn}
              disabled={busy}
              onPress={() =>
                present
                  ? failed(`Ainda há ${present} criança(s) presente(s). Registre todas as saídas antes de encerrar.`)
                  : Alert.alert('Encerrar ' + session.name + '?', 'Depois de encerrada, não dá para registrar novas entradas nesta sessão.', [
                      {text: 'Cancelar', style: 'cancel'},
                      {text: 'Encerrar', style: 'destructive', onPress: () => void change(session, 'closed')},
                    ])
              }
            />
          )}
        </>
      )}
    </ScrollView>
  );
}

function CheckIn({
  org,
  unit,
  page,
  done,
  fail,
}: {
  org: string;
  unit: string;
  page: KidsOperationsPage;
  done: (m: string, a?: Admitted) => void;
  fail: (m: string) => void;
}) {
  const [q, setQ] = useState(''),
    [found, setFound] = useState<Admission[]>([]),
    [searched, setSearched] = useState(false),
    [child, setChild] = useState<Admission | null>(null),
    [guardian, setGuardian] = useState(''),
    [group, setGroup] = useState(''),
    [checked, setChecked] = useState(false),
    [busy, setBusy] = useState(false),
    [receipt, setReceipt] = useState<{code: string; child: string} | null>(null);
  useEffect(() => {
    let live = true;
    setSearched(false);
    if (q.trim().length < 2 || !supabase) return setFound([]);
    const t = setTimeout(() => {
      void supabase!.rpc('kids_admission_choices', {p_organization: org, p_unit: unit, p_session: page.sessionId, p_search: q.trim()}).then((r) => {
        if (!live) return;
        setSearched(!r.error);
        if (r.error) fail('Não foi possível buscar agora. Confira a internet e tente de novo.');
        else setFound(((r.data as {items?: Admission[]})?.items || []) as Admission[]);
      });
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, org, unit, page.sessionId]);
  async function save() {
    if (!child || !guardian || !group || !checked || !supabase) return;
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
    setReceipt({code, child: child.name});
    done(child.name.split(' ')[0] + ' entrou. Entregue o comprovante ao responsável.', {attendance, child: child.name, code});
    setChild(null);
    setQ('');
    setGuardian('');
    setChecked(false);
  }
  if (receipt)
    return (
      <View style={[ui.card, {borderColor: colors.gold, borderWidth: 2, gap: 12}]}>
        <Text style={ui.h2}>Comprovante de {receipt.child.split(' ')[0]}</Text>
        <Text style={ui.copy}>
          O responsável fotografa este QR Code ou recebe pelo WhatsApp. Na saída, a recepção lê o código. Sem ele, só a coordenação libera.
        </Text>
        <Qr value={receipt.code} />
        <Primary
          label="Enviar comprovante"
          icon="share-social-outline"
          onPress={() => void Share.share({message: `Comprovante Kids de ${receipt.child}. Mostre na saída:\n${receipt.code}`})}
        />
        <Ghost label="Próxima criança" onPress={() => setReceipt(null)} />
      </View>
    );
  return (
    <View style={{gap: 10}}>
      {!child ? (
        <>
          <TextInput style={ui.input} placeholder="Nome da criança" placeholderTextColor={colors.muted} value={q} onChangeText={setQ} maxLength={80} />
          {found.map((c) => (
            <Pressable
              key={c.id}
              accessibilityRole="button"
              onPress={() => {
                setChild(c);
                setGuardian(c.guardians.length === 1 ? c.guardians[0]!.id : '');
              }}
              style={{paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line}}
            >
              <Text style={ui.h2}>{c.name}</Text>
              <Text style={ui.copy}>{c.guardians.length} responsável(is) autorizado(s)</Text>
            </Pressable>
          ))}
          {searched && !found.length && <Text style={ui.copy}>Ninguém encontrado (ou já entrou nesta sessão).</Text>}
        </>
      ) : (
        <View style={{gap: 12}}>
          <Text style={ui.h2}>{child.name}</Text>
          <Text style={ui.label}>Quem trouxe</Text>
          {child.guardians.map((g) => (
            <Check key={g.id} on={guardian === g.id} label={g.name} onPress={() => setGuardian(g.id)} />
          ))}
          <Text style={ui.label}>Sala</Text>
          <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
            {page.groups.map((g) => (
              <Chip
                key={g.id}
                role="radio"
                on={group === g.id}
                label={`${g.room} · ${g.className} (${g.occupied}/${g.capacity})`}
                onPress={() => setGroup(g.id)}
              />
            ))}
          </View>
          <Check on={checked} label="Conferi a identidade de quem trouxe a criança" onPress={() => setChecked(!checked)} />
          <Primary label="Registrar entrada" busy={busy} disabled={!guardian || !group || !checked} onPress={() => void save()} />
          <Ghost label="Trocar criança" onPress={() => setChild(null)} />
        </View>
      )}
    </View>
  );
}

function CheckOut({org, unit, page, done, fail}: {org: string; unit: string; page: KidsOperationsPage; done: (m: string) => void; fail: (m: string) => void}) {
  const [q, setQ] = useState(''),
    [pick, setPick] = useState<{id: string; name: string; version: number} | null>(null),
    [guardians, setGuardians] = useState<Guardian[] | null>(null),
    [guardian, setGuardian] = useState(''),
    [checked, setChecked] = useState(false),
    [code, setCode] = useState(''),
    [scanning, setScanning] = useState(false),
    [busy, setBusy] = useState(false),
    [permission, requestPermission] = useCameraPermissions();
  useEffect(() => {
    let live = true;
    setGuardians(null);
    setGuardian('');
    if (!pick || !supabase) return;
    void supabase.rpc('kids_pickup_guardians', {p_org: org, p_unit: unit, p_attendance: pick.id}).then((r) => {
      if (!live) return;
      if (r.error) {
        setGuardians([]);
        return fail(receptionError(r.error.message));
      }
      const list = ((r.data as {items?: Guardian[]})?.items || []) as Guardian[];
      setGuardians(list);
      setGuardian(list.find((g) => g.arrived)?.id || '');
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick?.id, org, unit]);
  const present = page.items.filter((i) => i.status === 'present' && (!q.trim() || i.name.toLowerCase().includes(q.trim().toLowerCase())));
  async function save() {
    if (!pick || !guardian || !checked || !supabase) return;
    const secret = code.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(secret)) return fail('Leia o QR Code do comprovante ou cole o código completo.');
    setBusy(true);
    fail('');
    const r = await supabase.rpc('kids_operations_save', {
      p_organization: org,
      p_unit: unit,
      p_request: randomUUID(),
      p_action: 'checkout',
      p_id: pick.id,
      p_version: pick.version,
      p_data: {guardianId: guardian, identityConfirmed: true, receiptSecret: secret},
    });
    setBusy(false);
    if (r.error) return fail(receptionError(r.error.message));
    const d = r.data as {ok?: boolean; remainingAttempts?: number; version?: number};
    if (d.ok === false) {
      setPick({...pick, version: d.version || pick.version + 1});
      setCode('');
      return fail(`Comprovante não confere. Restam ${d.remainingAttempts} tentativa(s); depois só a coordenação libera.`);
    }
    done(pick.name.split(' ')[0] + ' saiu com o responsável conferido.');
    setPick(null);
    setCode('');
    setChecked(false);
  }
  if (scanning)
    return (
      <View style={{height: 360, borderRadius: 16, overflow: 'hidden'}}>
        {permission?.granted ? (
          <CameraView
            style={{flex: 1}}
            facing="back"
            barcodeScannerSettings={{barcodeTypes: ['qr']}}
            onBarcodeScanned={(s) => {
              const m = /[a-f0-9]{64}/i.exec(s.data || '');
              if (m) {
                setCode(m[0].toLowerCase());
                setScanning(false);
              }
            }}
          />
        ) : (
          <Primary label="Permitir a câmera" icon="camera-outline" onPress={() => void requestPermission()} />
        )}
        <Ghost label="Cancelar leitura" onPress={() => setScanning(false)} />
      </View>
    );
  return (
    <View style={{gap: 10}}>
      {!pick ? (
        <>
          <TextInput style={ui.input} placeholder="Buscar criança presente" placeholderTextColor={colors.muted} value={q} onChangeText={setQ} maxLength={80} />
          {!present.length && <Text style={ui.copy}>Nenhuma criança presente {q ? 'com esse nome' : 'agora'}.</Text>}
          {present.map((i) => {
            const g = page.groups.find((x) => x.id === i.groupId);
            return (
              <Pressable
                key={i.id}
                accessibilityRole="button"
                onPress={() => setPick({id: i.id, name: i.name, version: i.version})}
                style={{flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line}}
              >
                <KidsChildPhoto org={org} unit={unit} profile={i.profileId} name={i.name} />
                <View style={{flex: 1}}>
                  <Text style={ui.h2}>
                    {i.tag ? 'nº ' + i.tag + ' · ' : ''}
                    {i.name}
                  </Text>
                  <Text style={ui.copy}>{g?.room || 'Sala'}</Text>
                </View>
              </Pressable>
            );
          })}
        </>
      ) : (
        <View style={{gap: 12}}>
          <Text style={ui.h2}>{pick.name}</Text>
          <Text style={ui.label}>Quem está retirando</Text>
          {!guardians ? (
            <Text style={ui.copy}>Carregando responsáveis autorizados…</Text>
          ) : (
            !guardians.length && <Text style={ui.copy}>Nenhum responsável autorizado para mostrar. Chame a coordenação.</Text>
          )}
          {guardians?.map((g) => (
            <Check
              key={g.id}
              on={guardian === g.id}
              label={g.name + (g.relationship ? ' · ' + g.relationship : '') + (g.arrived ? ' (trouxe)' : '')}
              onPress={() => setGuardian(g.id)}
            />
          ))}
          <Text style={ui.label}>Comprovante</Text>
          <Ghost
            label={code ? 'Código lido. Ler de novo' : 'Ler QR Code do comprovante'}
            icon={code ? 'checkmark-circle' : 'qr-code-outline'}
            onPress={() => setScanning(true)}
          />
          <TextInput
            style={ui.input}
            placeholder="ou cole o código do comprovante"
            placeholderTextColor={colors.muted}
            value={code}
            onChangeText={setCode}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={80}
          />
          <Check on={checked} label="Conferi a identidade de quem está retirando" onPress={() => setChecked(!checked)} />
          <Primary label="Registrar saída" busy={busy} disabled={!guardian || !checked || !code} onPress={() => void save()} />
          <Ghost label="Trocar criança" onPress={() => setPick(null)} />
        </View>
      )}
    </View>
  );
}
