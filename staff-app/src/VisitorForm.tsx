import {useCallback, useEffect, useRef, useState} from 'react';
import {KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View, type ScrollViewInstance} from 'react-native';
import {supabase} from './supabase';
import {colors, ui} from './theme';
import type {Unit} from './api';
import {Chip, Header, Notice, Primary, useBack, usePad} from './parts';
import {visitorError, visitorHeard, visitorPhoneMask} from '../../shared/visitors.ts';

type Recent = {person: string; name: string; source: string; at: string};

/** Vinha Equipe: a recepção cadastra o visitante na hora (mesmo destino do QR Code: Pessoas › Visitante). */
export default function VisitorForm({org, unit, back}: {org: string; unit: Unit; back: () => void}) {
  const [name, setName] = useState(''),
    [phone, setPhone] = useState(''),
    [email, setEmail] = useState(''),
    [firstTime, setFirstTime] = useState(true),
    [heard, setHeard] = useState(''),
    [contact, setContact] = useState(true),
    [visit, setVisit] = useState(false),
    [prayer, setPrayer] = useState(''),
    [note, setNote] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [done, setDone] = useState(''),
    [recent, setRecent] = useState<Recent[]>([]);
  const pad = usePad(),
    scroll = useRef<ScrollViewInstance>(null);
  useBack(back);
  // Cadastros dos últimos 7 dias (recepção e QR Code): evita cadastrar a mesma pessoa duas vezes.
  const loadRecent = useCallback(() => {
    void supabase?.rpc('visitor_staff', {p_org: org, p_unit: unit.id, p_action: 'recent', p_data: {}}).then((r) => {
      if (!r.error) setRecent((r.data as {items?: Recent[]} | null)?.items || []);
    });
  }, [org, unit.id]);
  useEffect(loadRecent, [loadRecent]);
  async function save() {
    if (!supabase || busy) return;
    setError('');
    setDone('');
    if (name.trim().split(/\s+/).length < 2) return setError('Digite nome e sobrenome.');
    if (phone.replace(/\D/g, '').length < 10) return setError('Digite o WhatsApp com DDD.');
    setBusy(true);
    const r = await supabase.rpc('visitor_staff', {
      p_org: org,
      p_unit: unit.id,
      p_action: 'save',
      p_data: {name, phone, email, firstTime, contact, visit, prayer, note, ...(heard ? {heard} : {})},
    });
    setBusy(false);
    if (r.error) return setError(visitorError(r.error.message));
    setDone(name.trim());
    loadRecent();
    scroll.current?.scrollTo({y: 0, animated: true});
    setName('');
    setPhone('');
    setEmail('');
    setHeard('');
    setPrayer('');
    setNote('');
    setFirstTime(true);
    setVisit(false);
    setContact(true);
  }
  const chip = (on: boolean, label: string, onPress: () => void) => <Chip key={label} on={on} label={label} onPress={onPress} />;
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{flex: 1}}>
      <Header over={unit.name} title="Cadastrar visitante" back={back} />
      <ScrollView ref={scroll} contentContainerStyle={pad} keyboardShouldPersistTaps="handled">
        {!!done && <Notice tone="ok" text={done + ' foi cadastrado(a). Pode incluir a próxima pessoa.'} />}
        <Text style={ui.copy}>O cadastro entra em Pessoas como Visitante, com acompanhamento pendente para a equipe de integração.</Text>
        <Text style={ui.label}>Nome e sobrenome</Text>
        <TextInput accessibilityLabel="Nome e sobrenome" style={ui.input} value={name} onChangeText={setName} autoCapitalize="words" maxLength={120} />
        <Text style={ui.label}>WhatsApp</Text>
        <TextInput
          accessibilityLabel="WhatsApp"
          style={ui.input}
          value={phone}
          onChangeText={(v) => setPhone(visitorPhoneMask(v))}
          keyboardType="phone-pad"
          placeholderTextColor={colors.muted}
          placeholder="(11) 98888-7777"
        />
        <Text style={ui.label}>E-mail (opcional)</Text>
        <TextInput
          accessibilityLabel="E-mail (opcional)"
          style={ui.input}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          keyboardType="email-address"
          maxLength={160}
        />
        <Text style={ui.label}>Primeira vez?</Text>
        <View style={{flexDirection: 'row', gap: 8}}>
          {chip(firstTime, 'Sim', () => setFirstTime(true))}
          {chip(!firstTime, 'Já veio antes', () => setFirstTime(false))}
        </View>
        <Text style={ui.label}>Como conheceu a igreja</Text>
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
          {visitorHeard.map(([k, l]) => chip(heard === k, l, () => setHeard(heard === k ? '' : k)))}
        </View>
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
          {chip(contact, 'Aceita contato', () => setContact(!contact))}
          {chip(visit, 'Quer receber visita', () => setVisit(!visit))}
        </View>
        <Text style={ui.label}>Pedido de oração (opcional)</Text>
        <TextInput
          accessibilityLabel="Pedido de oração (opcional)"
          style={[ui.input, {minHeight: 90, paddingTop: 12, textAlignVertical: 'top'}]}
          value={prayer}
          onChangeText={setPrayer}
          multiline
          maxLength={500}
        />
        <Text style={ui.label}>Observação da recepção (opcional)</Text>
        <TextInput
          accessibilityLabel="Observação da recepção (opcional)"
          style={ui.input}
          value={note}
          onChangeText={setNote}
          maxLength={300}
          placeholderTextColor={colors.muted}
          placeholder="Ex.: veio com a família Souza"
        />
        {!!error && <Notice tone="danger" text={error} />}
        <Primary label="Salvar visitante" busy={busy} onPress={() => void save()} />
        {!!recent.length && (
          <View style={[ui.card, {gap: 12, marginTop: 8}]}>
            <Text style={ui.h2}>Chegaram nos últimos 7 dias ({recent.length === 50 ? '50 mais recentes' : recent.length})</Text>
            {recent.slice(0, 8).map((v) => (
              <View key={v.person + v.at} style={{flexDirection: 'row', justifyContent: 'space-between', gap: 12}}>
                <Text style={{flex: 1, color: colors.text, fontSize: 15, fontWeight: '600'}}>{v.name}</Text>
                <Text style={ui.copy}>
                  {new Date(v.at).toLocaleDateString('pt-BR', {weekday: 'short', day: '2-digit', month: '2-digit'})}
                  {v.source === 'qr' ? ' · QR Code' : ''}
                </Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
