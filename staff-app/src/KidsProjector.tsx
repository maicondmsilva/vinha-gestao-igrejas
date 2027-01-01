import {useCallback, useEffect, useRef, useState} from 'react';
import {Text, TextInput, View} from 'react-native';
import {supabase} from './supabase';
import {projectorMessage, type ProjectorState} from '../../shared/kids-calls.ts';
import {colors, ui} from './theme';
import {Check, Loading, Notice, Primary, Ghost} from './parts';

type Saved = {enabled: boolean; configured: boolean};
type Last = {state: ProjectorState; response?: string | null};
const fail = (m: string) =>
  /denied/.test(m)
    ? 'Somente a coordenação do Kids ou a administração configura o telão.'
    : /missing/.test(m)
      ? 'Informe a chave e o token do Holyrics antes de ligar ou testar.'
      : /invalid/.test(m)
        ? 'Revise a chave e o token.'
        : 'Não foi possível falar com o servidor. Tente de novo.';

/** Kids › Configurar › Telão: liga os chamados da sala ao Holyrics. A chave fica no cofre e não volta para a tela. */
export default function KidsProjector({org, unit}: {org: string; unit: string}) {
  const [saved, setSaved] = useState<Saved | null>(null),
    [on, setOn] = useState(true),
    [key, setKey] = useState(''),
    [token, setToken] = useState(''),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState<{tone: 'ok' | 'warn'; text: string} | null>(null),
    live = useRef(true);
  const call = useCallback(
    async <T,>(action: string, data: object = {}): Promise<T> => {
      const r = await supabase!.rpc('kids_projector', {p_org: org, p_unit: unit, p_action: action, p_data: data});
      if (r.error) throw Error(fail(r.error.message));
      return r.data as T;
    },
    [org, unit],
  );
  const load = useCallback(async () => {
    setError('');
    try {
      const s = await call<Saved>('get');
      if (!live.current) return;
      setSaved(s);
      setOn(s.configured ? s.enabled : true);
    } catch (e) {
      if (live.current) setError((e as Error).message);
    }
  }, [call]);
  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
    };
  }, [load]);
  async function test() {
    await call('test');
    for (let i = 0; i < 6 && live.current; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const s = await call<Last>('last');
      if (s.state === 'waiting') continue;
      return setNotice({tone: s.state === 'ok' ? 'ok' : 'warn', text: projectorMessage(s.state, s.response || '')});
    }
    setNotice({tone: 'warn', text: projectorMessage('offline')});
  }
  async function run(what: 'save' | 'test') {
    setBusy(what);
    setError('');
    setNotice(null);
    try {
      if (what === 'save') {
        const s = await call<Saved>('save', {enabled: on, apiKey: key.trim(), token: token.trim()});
        setSaved(s);
        setKey('');
        setToken('');
        // Salvar já testa: chave errada aparece aqui, e não na hora de chamar uma família.
        if (s.enabled) await test();
        else setNotice({tone: 'ok', text: 'Telão desligado. Os chamados continuam no aplicativo.'});
      } else await test();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }
  if (!saved) return error ? <Notice tone="danger" text={error} retry={() => void load()} /> : <Loading label="Buscando o telão…" />;
  const dirty = !!key.trim() || !!token.trim() || on !== saved.enabled;
  return (
    <>
      {!!error && <Notice tone="danger" text={error} />}
      {notice && <Notice tone={notice.tone} text={notice.text} />}
      <View style={[ui.card, {gap: 12}]}>
        <Text style={ui.h2}>Telão (Holyrics)</Text>
        <Text style={ui.copy}>
          Quando a sala chama um responsável, o telão mostra só o número da etiqueta e a sala, por 1 minuto. O nome da criança nunca aparece.
        </Text>
        <Check on={on} label="Mostrar os chamados no telão desta igreja" onPress={() => setOn(!on)} />
        <View style={{gap: 6}}>
          <Text style={ui.label}>Chave (API_KEY)</Text>
          <TextInput
            accessibilityLabel="Chave do Holyrics"
            placeholder={saved.configured ? 'Salva. Preencha só para trocar' : 'Cole a chave'}
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={200}
            value={key}
            onChangeText={setKey}
            style={ui.input}
          />
        </View>
        <View style={{gap: 6}}>
          <Text style={ui.label}>Token</Text>
          <TextInput
            accessibilityLabel="Token do Holyrics"
            placeholder={saved.configured ? 'Salvo. Preencha só para trocar' : 'Cole o token'}
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={200}
            value={token}
            onChangeText={setToken}
            style={ui.input}
          />
        </View>
        <Primary label="Salvar e testar" icon="checkmark" busy={busy === 'save'} disabled={!dirty || !!busy} onPress={() => void run('save')} />
        {saved.configured && (
          <Ghost label={busy === 'test' ? 'Testando…' : 'Testar telão'} icon="tv-outline" disabled={!!busy} onPress={() => void run('test')} />
        )}
      </View>
      <View style={ui.card}>
        <Text style={ui.h2}>Onde encontrar no Holyrics</Text>
        <Text style={ui.copy}>1. No computador do telão, abra Arquivo › Configurações › API Server.</Text>
        <Text style={ui.copy}>2. Ative o acesso pela internet e copie a API_KEY.</Text>
        <Text style={ui.copy}>3. Em Gerenciar permissões, crie um token para a Vinha e libere a ação SetAlert.</Text>
        <Text style={ui.copy}>4. Cole os dois aqui. Durante o culto, o computador precisa estar ligado e com internet.</Text>
      </View>
    </>
  );
}
