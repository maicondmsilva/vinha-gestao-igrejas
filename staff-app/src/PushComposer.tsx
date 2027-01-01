import {useEffect, useState} from 'react';
import {Alert, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View} from 'react-native';
import * as Crypto from 'expo-crypto';
import {api, ApiError, authHeaders, type Unit} from './api';
import {fieldErrors} from '../../shared/contract/errors.ts';
import {pushCampaignSchema, pushImageUrl, pushLimits, pushRoles, type PushOptions, type PushReach, type PushSegment} from '../../shared/contract/push.ts';
import {colors, ui} from './theme';
import {Chip, Ghost, Header, Loading, Notice, Primary, useBack, usePad} from './parts';

type Options = PushOptions;
type Reach = PushReach;

/** Push from the phone: destinations are only the churches the server says this person may publish to. */
export default function PushComposer({org, unit, back}: {org: string; unit: Unit; back: () => void}) {
  const [options, setOptions] = useState<Options | null>(null),
    [title, setTitle] = useState(''),
    [body, setBody] = useState(''),
    [targets, setTargets] = useState<string[]>([unit.id]),
    [cells, setCells] = useState<string[]>([]),
    [groups, setGroups] = useState<string[]>([]),
    [roles, setRoles] = useState<string[]>([]),
    [peopleGroups, setPeopleGroups] = useState<string[]>([]),
    [groupList, setGroupList] = useState<{id: string; name: string}[]>([]),
    [extra, setExtra] = useState<Record<string, unknown>>({}),
    [segments, setSegments] = useState<PushSegment[]>([]),
    [segment, setSegment] = useState(''),
    [images, setImages] = useState<{id: string; name: string}[] | null>(null),
    [image, setImage] = useState(''),
    [headers, setHeaders] = useState<Record<string, string>>({}),
    [mode, setMode] = useState<'now' | 'schedule'>('now'),
    [day, setDay] = useState(''),
    [time, setTime] = useState('19:00'),
    [reach, setReach] = useState<Reach | null>(null),
    [reachFailed, setReachFailed] = useState(false),
    [attempt, setAttempt] = useState(0),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(''),
    [error, setError] = useState(''),
    [fields, setFields] = useState<Record<string, string>>({}),
    [request, setRequest] = useState(() => Crypto.randomUUID());
  const pad = usePad();
  useBack(back);
  useEffect(() => {
    setError('');
    api<Options>('/api/push/campaigns?' + new URLSearchParams({unit: unit.id, options: '1'}), org)
      .then((o) => {
        setOptions(o);
        setTargets((t) => t.filter((id) => o.units.some((u) => u.id === id)));
      })
      .catch((e) => setError((e as Error).message));
    api<{items: PushSegment[]}>('/api/push/segments?' + new URLSearchParams({unit: unit.id}), org)
      .then((d) => setSegments(d.items || []))
      .catch(() => setSegments([]));
    void authHeaders(org).then(setHeaders);
    api<{items: {id: string; name: string}[]}>('/api/people-groups', org)
      .then((d) => setGroupList(d.items || []))
      .catch(() => setGroupList([]));
  }, [org, unit.id, attempt]);
  function applySegment(sg: PushSegment) {
    if (segment === sg.id) {
      setSegment('');
      setPeopleGroups([]);
      setRoles([]);
      setCells([]);
      setGroups([]);
      setExtra({});
      return;
    }
    const {roles: r, cells: c, groups: g, peopleGroups: pg, ...rest} = sg.audience;
    setSegment(sg.id);
    setPeopleGroups(pg || []);
    setRoles(r || []);
    setCells(c || []);
    setGroups(g || []);
    setExtra(rest);
  }
  function loadImages() {
    api<{items: {id: string; name: string}[]}>('/api/publishing-images?' + new URLSearchParams({unit: unit.id}), org)
      .then((d) => setImages(d.items || []))
      .catch(() => setImages([]));
  }
  const audience = {
    ...extra,
    ...(peopleGroups.length ? {peopleGroups} : {}),
    ...(roles.length ? {roles} : {}),
    ...(cells.length ? {cells} : {}),
    ...(groups.length ? {groups} : {}),
  };
  useEffect(() => {
    if (!options || !targets.length) return setReach(null);
    let live = true;
    setReach(null);
    setReachFailed(false);
    const timer = setTimeout(() => {
      api<Reach>('/api/push/campaigns', org, {method: 'POST', body: {unit: unit.id, action: 'preview', data: {targets, audience}}})
        .then((r) => live && setReach(r))
        .catch(() => live && setReachFailed(true));
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options, targets.join(), cells.join(), groups.join(), roles.join(), peopleGroups.join(), JSON.stringify(extra)]);
  async function send() {
    if (busy) return;
    const data = {
      title: title.trim(),
      body: body.trim(),
      targets,
      audience,
      link: {screen: 'inbox' as const, ...(image ? {image} : {})},
      mode,
      ...(mode === 'schedule' ? {sendAt: scheduleAt(day, time)} : {}),
      recurrence: 'none' as const,
      request,
    };
    // Same rules as the panel and the API (shared/contract/push.ts).
    const check = pushCampaignSchema.safeParse(data);
    if (!check.success) {
      const f = fieldErrors(check.error);
      setFields(f);
      setError(Object.values(f)[0]);
      return;
    }
    setFields({});
    setError('');
    setDone('');
    // O envio imediato não tem volta: confirma quantas pessoas recebem antes de disparar.
    if (mode === 'now' && !(await confirmSend(title.trim(), reach))) return;
    setBusy(true);
    try {
      await api('/api/push/campaigns', org, {method: 'POST', body: {unit: unit.id, action: 'create', data}});
      setDone(
        mode === 'schedule'
          ? `Agendado para ${new Date(scheduleAt(day, time)).toLocaleString('pt-BR', {dateStyle: 'short', timeStyle: 'short'})}.`
          : `Enviado para ${reach?.people ?? 'as'} pessoas. Os avisos chegam em até um minuto.`,
      );
      setTitle('');
      setBody('');
      setImage('');
      setRequest(Crypto.randomUUID());
    } catch (e) {
      setError((e as Error).message);
      setFields(e instanceof ApiError ? e.fields : {});
    } finally {
      setBusy(false);
    }
  }
  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const valid =
    title.trim().length >= 2 && body.trim().length >= 2 && targets.length > 0 && (mode === 'now' || (!!day && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)));
  const next14 = Array.from({length: 14}, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i);
    return d;
  });
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{flex: 1}}>
      <Header over={unit.name} title="Enviar push" back={back} />
      <ScrollView contentContainerStyle={pad} keyboardShouldPersistTaps="handled">
        {!options ? (
          error ? (
            <Notice tone="danger" text={error} retry={() => setAttempt((n) => n + 1)} />
          ) : (
            <Loading label="Buscando públicos…" />
          )
        ) : (
          <>
            <Text style={ui.label}>
              Título ({title.length}/{pushLimits.title})
            </Text>
            <TextInput
              style={[ui.input, !!fields.title && ui.inputInvalid]}
              maxLength={pushLimits.title}
              value={title}
              onChangeText={setTitle}
              placeholderTextColor={colors.muted}
              placeholder="Culto de domingo"
              accessibilityHint={fields.title}
            />
            <FieldError message={fields.title} />
            <Text style={ui.label}>
              Mensagem ({body.length}/{pushLimits.body})
            </Text>
            <TextInput
              style={[ui.input, {minHeight: 90, paddingTop: 12, textAlignVertical: 'top'}, !!fields.body && ui.inputInvalid]}
              multiline
              maxLength={pushLimits.body}
              value={body}
              onChangeText={setBody}
              placeholderTextColor={colors.muted}
              placeholder="Hoje às 19h. Traga sua família!"
              accessibilityHint={fields.body}
            />
            <FieldError message={fields.body} />
            <View style={[ui.card, {backgroundColor: colors.brandSoft}]}>
              <Text style={{fontWeight: '700', color: colors.text}}>{title || 'Título da notificação'}</Text>
              <Text style={ui.copy}>{body || 'Assim o aviso aparece na tela do celular.'}</Text>
              {!!image && <Image source={{uri: pushImageUrl(image), headers}} style={{height: 140, borderRadius: 12, marginTop: 6}} resizeMode="cover" />}
            </View>
            <Text style={ui.label}>Imagem de capa (opcional)</Text>
            {images === null ? (
              <Ghost label="Escolher do banco de imagens" icon="image-outline" onPress={loadImages} />
            ) : !images.length ? (
              <Text style={ui.copy}>Nenhuma imagem no banco. Envie imagens pelo painel, em Comunicação.</Text>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap: 8}}>
                <Pressable accessibilityRole="button" onPress={() => setImage('')} style={[ui.chip, {justifyContent: 'center'}, !image && ui.chipOn]}>
                  <Text style={{color: !image ? '#fff' : colors.text}}>Sem capa</Text>
                </Pressable>
                {images.map((im) => (
                  <Pressable
                    key={im.id}
                    accessibilityRole="radio"
                    accessibilityLabel={im.name}
                    accessibilityState={{checked: image === im.id}}
                    onPress={() => setImage(im.id)}
                  >
                    <Image
                      source={{uri: pushImageUrl(im.id), headers}}
                      style={{width: 96, height: 72, borderRadius: 10, borderWidth: 3, borderColor: image === im.id ? colors.gold : 'transparent'}}
                    />
                  </Pressable>
                ))}
              </ScrollView>
            )}
            <FieldError message={fields['link.image']} />
            {!!segments.length && (
              <>
                <Text style={ui.label}>Públicos salvos</Text>
                <Chips items={segments} selected={segment ? [segment] : []} toggle={(id) => applySegment(segments.find((x) => x.id === id)!)} />
              </>
            )}
            <Text style={ui.label}>Igrejas que recebem</Text>
            <Chips items={options.units} selected={targets} toggle={(id) => toggle(targets, setTargets, id)} />
            <FieldError message={fields.targets} />
            {!!options.cells.filter((c) => targets.includes(c.unit)).length && (
              <>
                <Text style={ui.label}>Somente estas células (opcional)</Text>
                <Chips items={options.cells.filter((c) => targets.includes(c.unit))} selected={cells} toggle={(id) => toggle(cells, setCells, id)} />
              </>
            )}
            {!!options.groups.filter((g) => targets.includes(g.unit)).length && (
              <>
                <Text style={ui.label}>Somente estes ministérios (opcional)</Text>
                <Chips items={options.groups.filter((g) => targets.includes(g.unit))} selected={groups} toggle={(id) => toggle(groups, setGroups, id)} />
              </>
            )}
            {!!groupList.length && (
              <>
                <Text style={ui.label}>Somente estes grupos (opcional)</Text>
                <Chips items={groupList} selected={peopleGroups} toggle={(id) => toggle(peopleGroups, setPeopleGroups, id)} />
              </>
            )}
            <Text style={ui.label}>Somente estas funções (opcional)</Text>
            <Chips items={pushRoles.map((r) => ({id: r, name: roleNames[r]}))} selected={roles} toggle={(id) => toggle(roles, setRoles, id)} />
            <Text style={ui.label}>Quando enviar</Text>
            <Chips
              items={[
                {id: 'now', name: 'Agora'},
                {id: 'schedule', name: 'Agendar'},
              ]}
              selected={[mode]}
              toggle={(id) => setMode(id as 'now' | 'schedule')}
            />
            {mode === 'schedule' && (
              <>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap: 8}}>
                  {next14.map((d) => {
                    const k = isoDay(d),
                      on = day === k;
                    return (
                      <Pressable
                        key={k}
                        accessibilityRole="radio"
                        accessibilityState={{checked: on}}
                        onPress={() => setDay(k)}
                        style={[ui.chip, {alignItems: 'center'}, on && ui.chipOn]}
                      >
                        <Text style={{color: on ? '#fff' : colors.muted, fontSize: 11, fontWeight: '700'}}>
                          {d.toLocaleDateString('pt-BR', {weekday: 'short'})}
                        </Text>
                        <Text style={{color: on ? '#fff' : colors.text, fontWeight: '800', fontSize: 16}}>
                          {d.getDate()}/{d.getMonth() + 1}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                <Text style={ui.label}>Horário</Text>
                <TextInput
                  style={[ui.input, {width: 120}, !!fields.sendAt && ui.inputInvalid]}
                  value={time}
                  keyboardType="number-pad"
                  maxLength={5}
                  onChangeText={(v) => {
                    const d = v.replace(/\D/g, '').slice(0, 4);
                    setTime(d.length <= 2 ? d : d.slice(0, 2) + ':' + d.slice(2));
                  }}
                />
                <FieldError message={fields.sendAt} />
              </>
            )}
            <Text style={ui.copy} accessibilityLiveRegion="polite">
              {!targets.length
                ? 'Escolha ao menos uma igreja.'
                : reach
                  ? `Alcance agora: ${reach.people} pessoas em ${reach.devices} aparelhos.`
                  : reachFailed
                    ? 'Não foi possível calcular o alcance agora. O envio continua disponível.'
                    : 'Calculando alcance…'}
            </Text>
            {!!error && <Notice tone="danger" text={error} />}
            {!!done && <Notice tone="ok" text={done} />}
            <Primary
              label={mode === 'schedule' ? 'Agendar envio' : 'Enviar agora'}
              icon="paper-plane-outline"
              busy={busy}
              disabled={!valid}
              onPress={() => void send()}
            />
            <Text style={[ui.copy, {fontSize: 13}]}>
              Repetição, filtros por idade e novos públicos salvos ficam no painel da Vinha, em Comunicação → Push para o app.
            </Text>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const confirmSend = (title: string, reach: Reach | null) =>
  new Promise<boolean>((resolve) =>
    Alert.alert(
      'Enviar agora?',
      `“${title}” vai para ${reach ? (reach.people === 1 ? '1 pessoa' : reach.people + ' pessoas') : 'o público escolhido'}. Depois de enviado, não dá para cancelar.`,
      [
        {text: 'Revisar', style: 'cancel', onPress: () => resolve(false)},
        {text: 'Enviar', onPress: () => resolve(true)},
      ],
      {cancelable: true, onDismiss: () => resolve(false)},
    ),
  );
const roleNames: Record<string, string> = {
  owner: 'Responsável',
  pastor: 'Pastores',
  admin: 'Administração',
  secretary: 'Secretaria',
  finance: 'Financeiro',
  leader: 'Líderes',
  member: 'Membros',
  viewer: 'Visitantes do app',
};
const isoDay = (d: Date) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
/** Data e hora escolhidas no aparelho (horário local) em ISO. */
const scheduleAt = (day: string, time: string) => (day && time ? new Date(day + 'T' + time + ':00').toISOString() : '');

function Chips({items, selected, toggle}: {items: {id: string; name: string}[]; selected: string[]; toggle: (id: string) => void}) {
  return (
    <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
      {items.map((i) => (
        <Chip key={i.id} role="checkbox" on={selected.includes(i.id)} label={i.name} onPress={() => toggle(i.id)} />
      ))}
    </View>
  );
}

function FieldError({message}: {message?: string}) {
  return message ? (
    <Text style={ui.fieldError} accessibilityRole="alert">
      {message}
    </Text>
  ) : null;
}
