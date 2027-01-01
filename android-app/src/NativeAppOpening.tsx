import {useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Image, Pressable, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {StatusBar} from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import {File, Paths} from 'expo-file-system';
import {VideoView, useVideoPlayer} from 'expo-video';
import type {ChurchRpc} from '../../shared/member-church';
import {openingValid, type AppOpening} from '../../shared/ministry-media';

/**
 * Abertura do app: o vídeo (ou foto) da igreja é a PRIMEIRA tela, toda vez que o app abre.
 * - A tela do sistema fica preta e sem ícone (expo-splash-screen) e só sai quando o vídeo já está na tela.
 * - O vídeo fica guardado no aparelho: nas próximas aberturas começa na hora, sem esperar a internet.
 *   A versão nova definida na Central é baixada em segundo plano e passa a valer na abertura seguinte.
 * - Nada de logo, cor ou carregando antes do vídeo. Se o app ainda estiver carregando quando o vídeo
 *   acabar, fica no último quadro até seguir para o login ou para dentro do app.
 */
type Cached = {opening: AppOpening; local: string | null};

const cacheFile = () => new File(Paths.document, 'vinha-opening.json');

function readCache(): Cached | null {
  try {
    const f = cacheFile();
    if (!f.exists) return null;
    const raw = JSON.parse(f.textSync()) as {opening?: unknown; file?: unknown};
    const opening = openingValid(raw.opening);
    if (!opening || opening.kind === 'none') return null;
    let local: string | null = null;
    if (opening.kind === 'video' && typeof raw.file === 'string' && /^vinha-opening-[\w-]+\.mp4$/.test(raw.file)) {
      const v = new File(Paths.document, raw.file);
      if (v.exists && v.size > 0) local = v.uri;
    }
    return {opening, local};
  } catch {
    return null;
  }
}

/** Guarda a abertura atual e baixa o vídeo para a próxima vez (sem travar nada). */
async function storeCache(opening: AppOpening | null) {
  try {
    const f = cacheFile();
    if (!opening) {
      if (f.exists) f.delete();
      return;
    }
    let file: string | null = null;
    if (opening.kind === 'video') {
      file = `vinha-opening-${opening.version}-${hash(opening.url)}.mp4`;
      const target = new File(Paths.document, file);
      if (!target.exists || target.size === 0) {
        if (target.exists) target.delete();
        await File.downloadFileAsync(opening.url, target);
      }
    }
    await f.write(JSON.stringify({opening, file}));
    // Apaga vídeos de versões antigas.
    for (const item of Paths.document.list()) if (item instanceof File && /^vinha-opening-.+\.mp4$/.test(item.name) && item.name !== file) item.delete();
  } catch {
    /* sem espaço ou sem internet: tenta de novo na próxima abertura */
  }
}

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

const hideSplash = () => void SplashScreen.hideAsync().catch(() => undefined);

export default function NativeAppOpening({rpc, org, ready, onDone}: {rpc: ChurchRpc; org: string | null; ready: boolean; onDone: () => void}) {
  const [cached] = useState(readCache),
    [opening, setOpening] = useState<AppOpening | null>(cached?.opening || null),
    [checked, setChecked] = useState(!!cached),
    [finished, setFinished] = useState(false),
    [reduce, setReduce] = useState(false),
    done = useRef(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduce);
    // Segurança: a tela preta do sistema nunca fica presa.
    const t = setTimeout(hideSplash, 5000);
    return () => {
      clearTimeout(t);
      hideSplash();
    };
  }, []);
  // Confere na Central se a abertura mudou (espera até 3 s só quando ainda não há nada guardado).
  useEffect(() => {
    if (!org) return;
    let live = true;
    const timer = setTimeout(() => live && setChecked(true), 3000);
    Promise.resolve(rpc.rpc('member_app_opening', {p_org: org}))
      .then((r) => {
        if (!live || r.error) return;
        const o = openingValid(r.data),
          next = o && o.kind !== 'none' ? o : null;
        // Sem nada guardado: usa a da Central agora (desta vez o vídeo vem pela internet).
        if (!cached) setOpening(next);
        void storeCache(next);
      })
      .catch(() => undefined)
      .finally(() => live && setChecked(true));
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [rpc, org, cached]);
  // Quem pediu "reduzir movimento" no celular não vê vídeo (acessibilidade).
  const media = opening && !(reduce && opening.kind === 'video') ? opening : null;
  useEffect(() => {
    if (!media) return;
    const timer = setTimeout(() => setFinished(true), media.seconds * 1000);
    return () => clearTimeout(timer);
  }, [media]);
  // Segue quando a abertura terminou (ou não existe) e o app já sabe se há sessão.
  useEffect(() => {
    if (done.current || !ready || !checked || (media && !finished)) return;
    done.current = true;
    hideSplash();
    onDone();
  }, [ready, checked, media, finished, onDone]);
  const finish = () => setFinished(true);
  const {width, height} = useWindowDimensions(),
    full = {position: 'absolute' as const, top: 0, left: 0, width, height};
  const source = media?.kind === 'video' ? (cached?.opening === media && cached.local) || media.url : null;
  return (
    <View style={st.fill}>
      <StatusBar hidden />
      {source && <IntroVideo source={source} onShown={hideSplash} onFinish={finish} style={full} />}
      {media?.kind === 'image' && (
        <Image
          source={{uri: media.url}}
          accessibilityLabel={media.title || 'Boas-vindas à igreja'}
          onLoad={hideSplash}
          onError={finish}
          style={full}
          resizeMode="cover"
        />
      )}
      {media && !finished && (
        <Pressable accessibilityRole="button" accessibilityLabel="Pular abertura" onPress={finish} style={st.skip} hitSlop={12}>
          <Text style={st.skipText}>Pular</Text>
        </Pressable>
      )}
    </View>
  );
}

function IntroVideo({
  source,
  onShown,
  onFinish,
  style,
}: {
  source: string;
  onShown: () => void;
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
        if (e.status === 'readyToPlay') onShown();
        if (e.status === 'error') {
          onShown();
          onFinish();
        }
      });
    return () => {
      a.remove();
      b.remove();
    };
  }, [player, onShown, onFinish]);
  // Tela cheia: o vídeo cobre todo o aparelho (corta as bordas se a proporção for diferente).
  // Ao terminar, fica parado no último quadro até o app seguir.
  return <VideoView player={player} nativeControls={false} contentFit="cover" surfaceType="textureView" style={style} />;
}

const st = StyleSheet.create({
  fill: {flex: 1, backgroundColor: '#000'},
  skip: {position: 'absolute', top: 52, right: 20, backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8},
  skipText: {color: '#fff', fontWeight: '700', fontSize: 15},
});
