import {useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, ActivityIndicator, Image, Pressable, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {StatusBar} from 'expo-status-bar';
import {VideoView, useVideoPlayer} from 'expo-video';
import type {ChurchRpc} from '../../shared/member-church';
import {openingValid, type AppOpening} from '../../shared/ministry-media';

/**
 * Abertura do app: aparece TODA vez que o app é aberto, antes de qualquer tela (login ou início).
 * Foto ou vídeo da igreja em tela cheia, definidos pela equipe da Vinha na Central. Enquanto o app
 * carrega o ministério e a sessão, mostra a cor e a logo da igreja (nunca a tela de login).
 * Termina no fim do vídeo, no tempo máximo, ao tocar em "Pular" ou se a mídia falhar.
 */
export default function NativeAppOpening({
  rpc,
  org,
  ready,
  primary,
  logo,
  onDone,
}: {
  rpc: ChurchRpc;
  org: string | null;
  ready: boolean;
  primary: string;
  logo: string | null;
  onDone: () => void;
}) {
  const [opening, setOpening] = useState<AppOpening | null>(null),
    [checked, setChecked] = useState(false),
    [finished, setFinished] = useState(false),
    done = useRef(false);
  // Busca a abertura do ministério (até 3 s; sem resposta, segue sem abertura).
  useEffect(() => {
    if (!org) return;
    let live = true;
    const timer = setTimeout(() => live && setChecked(true), 3000);
    Promise.resolve(rpc.rpc('member_app_opening', {p_org: org}))
      .then(async (r) => {
        const o = openingValid(r.data),
          reduce = await AccessibilityInfo.isReduceMotionEnabled();
        if (!live) return;
        // Quem pediu "reduzir movimento" no celular não vê vídeo (acessibilidade).
        if (!r.error && o && o.kind !== 'none' && !(reduce && o.kind === 'video')) setOpening(o);
        setChecked(true);
      })
      .catch(() => live && setChecked(true));
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [rpc, org]);
  // Tempo máximo da abertura.
  useEffect(() => {
    if (!opening) return;
    const timer = setTimeout(() => setFinished(true), opening.seconds * 1000);
    return () => clearTimeout(timer);
  }, [opening]);
  // Segue quando a abertura terminou (ou não existe) e o app já sabe se há sessão.
  useEffect(() => {
    if (done.current || !ready || !checked || (opening && !finished)) return;
    done.current = true;
    onDone();
  }, [ready, checked, opening, finished, onDone]);
  const finish = () => setFinished(true);
  // Medida exata da tela: a mídia cobre o aparelho inteiro, inclusive atrás das barras do sistema.
  const {width, height} = useWindowDimensions(),
    full = {position: 'absolute' as const, top: 0, left: 0, width, height};
  return (
    <View style={[st.fill, {backgroundColor: opening ? '#000' : primary}]}>
      <StatusBar hidden />
      {opening?.kind === 'video' && !finished && <IntroVideo source={opening.url} onFinish={finish} style={full} />}
      {opening?.kind === 'image' && !finished && (
        <Image source={{uri: opening.url}} accessibilityLabel={opening.title || 'Boas-vindas à igreja'} onError={finish} style={full} resizeMode="cover" />
      )}
      {(!opening || finished) && (
        <View style={st.center}>
          {logo ? <Image source={{uri: logo}} accessibilityLabel="Logo da igreja" style={st.logo} resizeMode="contain" /> : null}
          <ActivityIndicator color="#ffffff" />
        </View>
      )}
      {opening && !finished && (
        <>
          {opening.title ? (
            <View style={st.caption} pointerEvents="none">
              <Text style={st.captionText}>{opening.title}</Text>
            </View>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Pular abertura" onPress={finish} style={st.skip} hitSlop={12}>
            <Text style={st.skipText}>Pular</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

function IntroVideo({
  source,
  onFinish,
  style,
}: {
  source: string;
  onFinish: () => void;
  style: {position: 'absolute'; top: number; left: number; width: number; height: number};
}) {
  const player = useVideoPlayer(source, (p) => {
    p.muted = true;
    p.loop = false;
    p.play();
  });
  useEffect(() => {
    const a = player.addListener('playToEnd', onFinish),
      b = player.addListener('statusChange', (e) => {
        if (e.status === 'error') onFinish();
      });
    return () => {
      a.remove();
      b.remove();
    };
  }, [player, onFinish]);
  // Tela cheia: o vídeo cobre todo o aparelho (corta as bordas se a proporção for diferente).
  return <VideoView player={player} nativeControls={false} contentFit="cover" surfaceType="textureView" style={style} />;
}

const st = StyleSheet.create({
  fill: {flex: 1},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24},
  logo: {width: 170, height: 110, marginBottom: 24},
  caption: {position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 24, paddingTop: 40, paddingBottom: 56, backgroundColor: 'rgba(0,0,0,0.35)'},
  captionText: {color: '#fff', fontSize: 20, fontWeight: '700', textAlign: 'center'},
  skip: {position: 'absolute', top: 52, right: 20, backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8},
  skipText: {color: '#fff', fontWeight: '700', fontSize: 15},
});
