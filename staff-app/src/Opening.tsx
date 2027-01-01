import {useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Animated, Easing, Image, StyleSheet, Text, View} from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import {colors} from './theme';

const hideSplash = () => void SplashScreen.hideAsync().catch(() => undefined);

/**
 * Abertura do Vinha Equipe: a marca já está na tela do sistema, no mesmo lugar; aqui o nome surge e,
 * com a sessão conferida, tudo se dissolve na primeira tela. Quem pede menos movimento não vê animação.
 */
export default function Opening({ready, onDone}: {ready: boolean; onDone: () => void}) {
  const name = useRef(new Animated.Value(0)).current,
    fade = useRef(new Animated.Value(1)).current,
    [shown, setShown] = useState(false),
    [still, setStill] = useState(false);
  useEffect(() => {
    let live = true,
      timer: ReturnType<typeof setTimeout> | undefined;
    void AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((reduce) => {
        if (!live) return;
        setStill(reduce);
        if (reduce) name.setValue(1);
        else Animated.timing(name, {toValue: 1, duration: 480, delay: 120, easing: Easing.out(Easing.cubic), useNativeDriver: true}).start();
        timer = setTimeout(() => live && setShown(true), reduce ? 300 : 1000);
      });
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [name]);
  // A tela do sistema cobre o app até ser retirada. A logo carregada é o melhor momento, mas não pode ser o único:
  // em aparelho lento a abertura termina antes de a imagem avisar, e o app ficaria preso na marca.
  useEffect(() => {
    const limit = setTimeout(hideSplash, 800);
    return () => {
      clearTimeout(limit);
      hideSplash();
    };
  }, []);
  useEffect(() => {
    if (!ready || !shown) return;
    if (still) return onDone();
    const out = Animated.timing(fade, {toValue: 0, duration: 260, useNativeDriver: true});
    out.start(({finished}) => finished && onDone());
    return () => out.stop();
  }, [ready, shown, still, fade, onDone]);
  return (
    <Animated.View style={[StyleSheet.absoluteFill, {backgroundColor: colors.brandDark, opacity: fade, alignItems: 'center', justifyContent: 'center'}]}>
      <Image
        source={require('../assets/splash-icon.png')}
        style={{width: 120, height: 120}}
        fadeDuration={0}
        onLoadEnd={hideSplash}
        accessibilityLabel="Vinha"
      />
      {/* Fora do fluxo: a marca continua exatamente no centro, como na tela do sistema. */}
      <View style={{position: 'absolute', top: '50%', marginTop: 84, alignItems: 'center'}}>
        <Animated.View
          style={{alignItems: 'center', gap: 4, opacity: name, transform: [{translateY: name.interpolate({inputRange: [0, 1], outputRange: [12, 0]})}]}}
        >
          <Text style={{color: colors.onBrand, fontSize: 28, fontWeight: '800'}}>Vinha Equipe</Text>
          <Text style={{color: colors.gold, fontSize: 15}}>Para quem faz o culto acontecer</Text>
        </Animated.View>
      </View>
    </Animated.View>
  );
}
