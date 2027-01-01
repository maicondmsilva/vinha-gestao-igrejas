import {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, AppState, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Text, TextInput, View} from 'react-native';
import {SafeAreaProvider, useSafeAreaInsets} from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import {StatusBar} from 'expo-status-bar';
import {isAuthRetryableFetchError} from '@supabase/supabase-js';
import {configured, supabase} from './src/supabase';
import {apiBase, appVersion, compat, ministries, myAccess, type Ministry, type Unit} from './src/api';
import type {StaffUnitAccess} from '../shared/contract/staff.ts';
import {staffRoleLabel as roleLabel} from '../shared/contract/staff.ts';
import type {CompatResponse} from '../shared/contract/apps.ts';
import {colors, ui} from './src/theme';
import {Empty, Ghost, Header, Icon, Loading, Notice, Primary, usePad, VinhaMark, type IconName} from './src/parts';
import Opening from './src/Opening';
import PushComposer from './src/PushComposer';
import TicketScanner from './src/TicketScanner';
import VisitorForm from './src/VisitorForm';
import KidsHub from './src/KidsHub';
import {isOnline, read, remove, setOnline, useOnline, withCache, write} from './src/store';
import {forgetEntries, purgeEntries, syncEntries, useEntry} from './src/entry';

type Screen = 'home' | 'push' | 'tickets' | 'kids' | 'visitor';
/** Quem está na conta. Fica no aparelho para o app abrir sem internet, quando a sessão não pode ser renovada. */
type Who = {id: string; email: string; name: string};
const whoKey = 'account';
/** Última igreja usada neste aparelho: quem serve sempre no mesmo lugar não escolhe de novo a cada culto. */
const lastPlace = 'vinha.equipe.last';
const hasTask = (u: StaffUnitAccess) => u.checkin || u.push || u.kids || u.visitors || u.kidsConfigure;

export default function App() {
  const [who, setWho] = useState<Who | null>(null),
    [ready, setReady] = useState(!supabase),
    [waited, setWaited] = useState(false),
    [opening, setOpening] = useState(true),
    [version, setVersion] = useState<CompatResponse | null>(null);
  const opened = useCallback(() => setOpening(false), []);
  // The platform can retire an old build before an API change reaches it (offline: keep working).
  useEffect(() => {
    void compat().then(setVersion);
  }, []);
  useEffect(() => {
    if (!supabase) return;
    purgeEntries();
    // Sem internet a renovação da sessão pode demorar: a abertura não fica presa e entra com a última conta.
    const limit = setTimeout(() => {
      const last = read<Who>(whoKey);
      if (last) {
        setOnline(false);
        setWho((now) => now || last);
        setReady(true);
      }
      setWaited(true);
    }, 5000);
    const enter = (u: {id: string; email?: string; user_metadata?: Record<string, unknown>}) => {
      const w = {id: u.id, email: u.email || '', name: String(u.user_metadata?.full_name || '')};
      write(whoKey, w);
      setWho((now) => (now && JSON.stringify(now) === JSON.stringify(w) ? now : w));
    };
    supabase.auth
      .getSession()
      .then(({data, error}) => {
        if (data.session) return enter(data.session.user);
        if (isAuthRetryableFetchError(error)) return setWho(read<Who>(whoKey));
        remove(whoKey);
        setWho(null);
      })
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(limit);
        setReady(true);
      });
    const {data} = supabase.auth.onAuthStateChange((event, s) => {
      if (s) return enter(s.user);
      if (event !== 'SIGNED_OUT') return;
      remove(whoKey);
      forgetEntries();
      setWho(null);
    });
    return () => {
      clearTimeout(limit);
      data.subscription.unsubscribe();
    };
  }, []);
  return (
    <SafeAreaProvider>
      <View style={ui.screen}>
        <StatusBar style="light" />
        {version?.status === 'update_required' ? (
          <Message title="Atualize o aplicativo" icon="cloud-download-outline" text={version.message} />
        ) : !configured ? (
          <Message title="Vinha Equipe" icon="construct-outline" text="Este aplicativo ainda não foi configurado com o servidor da Vinha." />
        ) : !ready ? (
          <>
            <Header title="Vinha Equipe" />
            <Loading label="Conferindo sua conta…" />
          </>
        ) : !who ? (
          <Login />
        ) : (
          <Workspace key={who.id} user={who} update={version?.status === 'update_available' ? version.message : ''} />
        )}
        {opening && <Opening ready={ready || waited} onDone={opened} />}
      </View>
    </SafeAreaProvider>
  );
}

function Message({title, text, icon}: {title: string; text: string; icon: IconName}) {
  return (
    <>
      <Header title="Vinha Equipe" />
      <View style={ui.pad}>
        <Empty icon={icon} title={title} text={text} />
      </View>
    </>
  );
}

function Login() {
  const inset = useSafeAreaInsets();
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [visible, setVisible] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit() {
    if (busy || !supabase) return;
    if (!email.trim() || !password) return setError('Preencha o e-mail e a senha.');
    setBusy(true);
    setError('');
    const r = await supabase.auth.signInWithPassword({email: email.trim(), password});
    if (r.error)
      setError(
        r.error.message.includes('Invalid')
          ? 'E-mail ou senha incorretos.'
          : r.error.status
            ? 'Não foi possível entrar agora. Tente de novo em instantes.'
            : 'Sem conexão. Confira a internet e tente de novo.',
      );
    setBusy(false);
  }
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{flex: 1, backgroundColor: colors.brandDark}}>
      <ScrollView contentContainerStyle={{flexGrow: 1}} keyboardShouldPersistTaps="handled" bounces={false}>
        <View
          style={{flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: 14, paddingTop: inset.top + 36, paddingBottom: 36, paddingHorizontal: 24}}
        >
          <VinhaMark size={88} />
          <Text accessibilityRole="header" style={{color: colors.onBrand, fontSize: 28, fontWeight: '800'}}>
            Vinha Equipe
          </Text>
          <Text style={{color: colors.brandSoft, fontSize: 16, lineHeight: 23, textAlign: 'center'}}>A operação do culto na palma da mão</Text>
        </View>
        <View style={{backgroundColor: colors.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 24, paddingBottom: inset.bottom + 24, gap: 12}}>
          <Text style={ui.copy}>Entre com a mesma conta que você usa no painel da Vinha.</Text>
          <Text style={ui.label}>E-mail</Text>
          <TextInput
            accessibilityLabel="E-mail"
            style={ui.input}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            keyboardType="email-address"
            value={email}
            onChangeText={setEmail}
          />
          <Text style={ui.label}>Senha</Text>
          <View>
            <TextInput
              accessibilityLabel="Senha"
              style={[ui.input, {paddingRight: 56}]}
              secureTextEntry={!visible}
              autoCapitalize="none"
              autoComplete="password"
              value={password}
              onChangeText={setPassword}
              onSubmitEditing={() => void submit()}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={visible ? 'Ocultar senha' : 'Mostrar senha'}
              onPress={() => setVisible(!visible)}
              style={{position: 'absolute', right: 2, top: 1, width: 48, height: 48, alignItems: 'center', justifyContent: 'center'}}
            >
              <Icon name={visible ? 'eye-off-outline' : 'eye-outline'} color={colors.muted} />
            </Pressable>
          </View>
          {!!error && <Notice tone="danger" text={error} />}
          <Primary label="Entrar" busy={busy} onPress={() => void submit()} style={{marginTop: 4}} />
          <Pressable
            accessibilityRole="link"
            onPress={() => void Linking.openURL(apiBase + '/recuperar-acesso')}
            style={{minHeight: 44, alignItems: 'center', justifyContent: 'center'}}
          >
            <Text style={{color: colors.brand, fontWeight: '700', fontSize: 15}}>Esqueci minha senha</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Workspace({user, update}: {user: Who; update: string}) {
  const email = user.email,
    pad = usePad();
  const [list, setList] = useState<Ministry[] | null>(null),
    [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0),
    [ministry, setMinistry] = useState<Ministry | null>(null),
    [unit, setUnit] = useState<Unit | null>(null),
    [access, setAccess] = useState<StaffUnitAccess[] | null>(null),
    [switching, setSwitching] = useState(false),
    [screen, setScreen] = useState<Screen>('home');
  const online = useOnline(),
    {queue, problem} = useEntry();
  // Entradas guardadas sem internet: envia ao abrir, ao voltar para o app e a cada 20 segundos.
  useEffect(() => {
    void syncEntries();
    const tick = () => {
      void syncEntries();
      // Sem internet: tenta de novo em segundo plano, e a própria resposta marca a volta da conexão.
      if (!isOnline()) void withCache(user.id + '.ministries', ministries).catch(() => undefined);
    };
    const t = setInterval(tick, 20000);
    const sub = AppState.addEventListener('change', (st) => st === 'active' && tick());
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [user.id]);
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) retry();
    wasOnline.current = online;
  }, [online]);
  // Quem tocou em "Trocar" escolhe a igreja na lista; a última usada só vale ao abrir o app.
  const chooseMinistry = (m: Ministry | null) => {
    setSwitching(true);
    setAccess(null);
    setUnit(null);
    setMinistry(m);
  };
  useEffect(() => {
    if (ministry && unit) void SecureStore.setItemAsync(lastPlace, JSON.stringify([ministry.organization_id, unit.id])).catch(() => undefined);
  }, [ministry, unit]);
  const retry = () => {
    setError('');
    setAttempt((n) => n + 1);
  };
  useEffect(() => {
    let live = true;
    Promise.all([withCache(user.id + '.ministries', ministries), readLast()])
      .then(([m, last]) => {
        if (!live) return;
        setList(m);
        const start = m.length === 1 ? m[0] : m.find((x) => x.organization_id === last[0]);
        if (start) setMinistry((now) => now || start);
      })
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);
  // What this person may do in each church comes from the platform (Configurações → Usuários e permissões).
  useEffect(() => {
    if (!ministry) return;
    let live = true;
    Promise.all([withCache(user.id + '.access.' + ministry.organization_id, () => myAccess(ministry.organization_id)), readLast()])
      .then(([all, last]) => {
        if (!live) return;
        const units = all.filter(hasTask);
        setAccess(units);
        const saved = last[0] === ministry.organization_id ? units.find((u) => u.id === last[1]) : undefined;
        const usual = switching ? null : saved || units.find((u) => u.id === ministry.default_unit_id) || null;
        setUnit((now) => (units.length === 1 ? units[0] : units.find((u) => u.id === now?.id) || usual));
      })
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ministry, attempt]);
  const here = access?.find((u) => u.id === unit?.id);
  const leave = () => void supabase?.auth.signOut({scope: 'local'});
  const signOut = () =>
    queue.length
      ? Alert.alert(
          'Há entradas para enviar',
          `${queue.length === 1 ? '1 entrada feita' : queue.length + ' entradas feitas'} sem internet ainda não ${queue.length === 1 ? 'foi enviada' : 'foram enviadas'}. Conecte à internet antes de sair.`,
          [
            {text: 'Continuar na conta', style: 'cancel'},
            {text: 'Sair assim mesmo', style: 'destructive', onPress: leave},
          ],
        )
      : leave();
  const home = () => setScreen('home');
  if (ministry && unit && screen !== 'home') {
    if (screen === 'push') return <PushComposer org={ministry.organization_id} unit={unit} back={home} />;
    if (screen === 'visitor') return <VisitorForm org={ministry.organization_id} unit={unit} back={home} />;
    if (screen === 'kids')
      return (
        <KidsHub
          org={ministry.organization_id}
          unit={unit}
          canOperate={!!here?.kids}
          canConfigure={!!here?.kidsConfigure}
          canStation={!!here?.kidsStations}
          back={home}
        />
      );
    return <TicketScanner org={ministry.organization_id} unit={unit} back={home} />;
  }
  if (error)
    return (
      <>
        <Header title="Vinha Equipe" />
        <View style={ui.pad}>
          <Notice tone="danger" text={error} retry={retry} />
          <Ghost label="Sair da conta" icon="log-out-outline" onPress={signOut} />
        </View>
      </>
    );
  if (!list || (ministry && !access))
    return (
      <>
        <Header title="Vinha Equipe" />
        <Loading label="Buscando suas igrejas…" />
      </>
    );
  if (!list.length)
    return (
      <>
        <Header title="Vinha Equipe" />
        <ScrollView contentContainerStyle={pad}>
          <Empty
            icon="people-outline"
            title="Nenhuma equipe encontrada"
            text={`${email} não tem função de equipe em nenhum ministério. Peça acesso à secretaria ou à administração da igreja.`}
          >
            <Ghost label="Conferir de novo" icon="refresh" onPress={retry} />
          </Empty>
          <Ghost label="Sair da conta" icon="log-out-outline" onPress={signOut} />
        </ScrollView>
      </>
    );
  if (ministry && access && !access.length)
    return (
      <>
        <Header over={ministry.organization_name} title="Vinha Equipe" />
        <ScrollView contentContainerStyle={pad}>
          <Empty
            icon="lock-closed-outline"
            title="Sem tarefas liberadas"
            text="Você ainda não pode validar entradas, cadastrar visitantes, operar o Kids nem enviar push. A administração libera no painel, em Configurações → Usuários e permissões."
          >
            <Ghost label="Conferir de novo" icon="refresh" onPress={retry} />
          </Empty>
          {list.length > 1 && <Ghost label="Trocar ministério" icon="swap-horizontal" onPress={() => chooseMinistry(null)} />}
          <Ghost label="Sair da conta" icon="log-out-outline" onPress={signOut} />
        </ScrollView>
      </>
    );
  if (!ministry || !unit)
    return (
      <>
        <Header over={ministry ? ministry.organization_name : 'Vinha Equipe'} title={ministry ? 'Em qual igreja você está?' : 'Onde você vai servir hoje?'} />
        <ScrollView contentContainerStyle={pad}>
          {(ministry ? access || [] : list).map((item) => {
            const id = 'organization_id' in item ? item.organization_id : item.id,
              name = 'organization_name' in item ? item.organization_name : item.name;
            return (
              <Row
                key={id}
                icon={ministry ? 'business-outline' : 'people-outline'}
                title={name}
                text={'role' in item ? roleLabel[item.role] || item.role : undefined}
                onPress={() => (ministry ? setUnit(item as Unit) : chooseMinistry(item as Ministry))}
              />
            );
          })}
          {ministry && list.length > 1 && <Ghost label="Trocar ministério" icon="swap-horizontal" onPress={() => chooseMinistry(null)} />}
          <Ghost label="Sair da conta" icon="log-out-outline" onPress={signOut} />
        </ScrollView>
      </>
    );
  const name = user.name.trim().split(/\s+/)[0];
  const canSwitch = list.length > 1 || (access?.length || 0) > 1;
  return (
    <>
      <Header over={ministry.organization_name} title={unit.name} />
      <ScrollView contentContainerStyle={pad}>
        <View style={{gap: 2, marginBottom: 4}}>
          <Text style={ui.h1}>{name ? 'Olá, ' + name : 'Olá'}</Text>
          <Text style={ui.copy}>O que você vai fazer agora?</Text>
        </View>
        {!!update && <Notice tone="warn" text={update} />}
        {!online && <Notice tone="warn" text="Sem internet. Validar entrada funciona com as listas já baixadas; o resto volta com a conexão." retry={retry} />}
        {!!queue.length && (
          <Notice
            tone="warn"
            text={
              (queue.length === 1 ? '1 entrada guardada neste aparelho.' : queue.length + ' entradas guardadas neste aparelho.') +
              ' ' +
              (problem || 'O envio é automático quando houver internet.')
            }
          />
        )}
        {here?.checkin && (
          <Row
            icon="qr-code-outline"
            title="Validar entrada"
            text="Leia o QR Code de ingressos, inscrições e retiradas de vendas."
            onPress={() => setScreen('tickets')}
          />
        )}
        {here?.visitors && (
          <Row
            icon="person-add-outline"
            title="Cadastrar visitante"
            text="Nome, WhatsApp e algumas perguntas. Vai para Pessoas como Visitante."
            onPress={() => setScreen('visitor')}
          />
        )}
        {(here?.kids || here?.kidsConfigure) && (
          <Row title="Kids" icon="happy-outline" text={kidsText(!!here.kids, !!here.kidsConfigure)} onPress={() => setScreen('kids')} />
        )}
        {here?.push && (
          <Row
            icon="notifications-outline"
            title="Enviar push"
            text="Avise o ministério, a igreja local ou as igrejas que você atende."
            onPress={() => setScreen('push')}
          />
        )}
        <View style={[ui.card, {marginTop: 8, gap: 12}]}>
          <View style={{gap: 2}}>
            <Text style={{color: colors.text, fontSize: 15, fontWeight: '700'}}>{roleLabel[ministry.role] || ministry.role}</Text>
            <Text style={ui.copy}>{email}</Text>
          </View>
          {canSwitch && (
            <Ghost
              label={list.length > 1 ? 'Trocar igreja ou ministério' : 'Trocar igreja'}
              icon="swap-horizontal"
              onPress={() => (list.length > 1 ? chooseMinistry(null) : setUnit(null))}
            />
          )}
          <Ghost label="Sair da conta" icon="log-out-outline" onPress={signOut} />
        </View>
        <Text style={[ui.copy, {fontSize: 13, textAlign: 'center'}]}>Vinha Equipe · versão {appVersion}</Text>
      </ScrollView>
    </>
  );
}

const kidsText = (operate: boolean, configure: boolean) =>
  operate && configure
    ? 'Recepção com QR Code, crianças nas salas e configuração.'
    : operate
      ? 'Recepção com QR Code e crianças nas salas.'
      : 'Salas, turmas, equipe e sessões.';

async function readLast(): Promise<string[]> {
  try {
    const v = JSON.parse((await SecureStore.getItemAsync(lastPlace)) || '[]') as unknown;
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

function Row({icon, title, text, onPress}: {icon: IconName; title: string; text?: string; onPress: () => void}) {
  return (
    <Pressable
      accessibilityRole="button"
      style={({pressed}) => [ui.card, {flexDirection: 'row', alignItems: 'center', gap: 14}, pressed && {backgroundColor: colors.brandSoft}]}
      onPress={onPress}
    >
      <View style={{width: 48, height: 48, borderRadius: 14, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center'}}>
        <Icon name={icon} size={25} />
      </View>
      <View style={{flex: 1, gap: 2}}>
        <Text style={ui.h2}>{title}</Text>
        {!!text && <Text style={ui.copy}>{text}</Text>}
      </View>
      <Icon name="chevron-forward" size={20} color={colors.muted} />
    </Pressable>
  );
}
