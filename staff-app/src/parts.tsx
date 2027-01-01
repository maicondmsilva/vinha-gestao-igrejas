// Peças visuais comuns a todas as telas do Vinha Equipe: marca, cabeçalho, botões, avisos e seleção.
import {useEffect, useRef, type ReactNode} from 'react';
import {ActivityIndicator, BackHandler, Image, Pressable, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import {colors, ui} from './theme';

export type IconName = keyof typeof Ionicons.glyphMap;
export function Icon({name, size = 22, color = colors.brand}: {name: IconName; size?: number; color?: string}) {
  return <Ionicons name={name} size={size} color={color} importantForAccessibility="no" accessibilityElementsHidden />;
}

/** Marca da Vinha (a mesma letra do painel). */
export function VinhaMark({size = 44}: {size?: number}) {
  return <Image source={require('../assets/vinha-mark.png')} style={{width: size, height: size}} accessibilityLabel="Vinha" />;
}

/** Botão voltar do Android: volta uma tela em vez de fechar o app. */
export function useBack(back: () => void) {
  const latest = useRef(back);
  latest.current = back;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      latest.current();
      return true;
    });
    return () => sub.remove();
  }, []);
}

/** Faixa verde do topo, com a marca (início) ou o botão voltar (demais telas). */
export function Header({over, title, back, right, children}: {over?: string; title: string; back?: () => void; right?: ReactNode; children?: ReactNode}) {
  const inset = useSafeAreaInsets();
  return (
    <View
      style={{
        backgroundColor: colors.brandDark,
        paddingTop: inset.top + 12,
        paddingHorizontal: 20,
        paddingBottom: 18,
        gap: 14,
        borderBottomLeftRadius: 24,
        borderBottomRightRadius: 24,
      }}
    >
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
        {back ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Voltar"
            onPress={back}
            hitSlop={4}
            style={({pressed}) => [
              {width: 44, height: 44, borderRadius: 14, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center'},
              pressed && {opacity: 0.7},
            ]}
          >
            <Icon name="arrow-back" color={colors.onBrand} />
          </Pressable>
        ) : (
          <VinhaMark />
        )}
        <View style={{flex: 1}}>
          {!!over && (
            <Text numberOfLines={1} style={{color: colors.gold, fontSize: 13, fontWeight: '700'}}>
              {over}
            </Text>
          )}
          <Text numberOfLines={2} accessibilityRole="header" style={{color: colors.onBrand, fontSize: 21, fontWeight: '800'}}>
            {title}
          </Text>
        </View>
        {right}
      </View>
      {children}
    </View>
  );
}

/** Espaço do fim da rolagem, acima da barra de navegação do aparelho. */
export function usePad() {
  const inset = useSafeAreaInsets();
  return [ui.pad, {paddingBottom: inset.bottom + 28}];
}

export function Primary({
  label,
  onPress,
  busy = false,
  disabled = false,
  icon,
  style,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
}) {
  const off = busy || disabled;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{disabled: off, busy}}
      disabled={off}
      onPress={onPress}
      style={({pressed}) => [
        ui.primary,
        {flexDirection: 'row', gap: 10},
        pressed && {backgroundColor: colors.brandDark},
        disabled && !busy && {opacity: 0.45},
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={colors.onBrand} />
      ) : (
        <>
          {icon && <Icon name={icon} color={colors.onBrand} />}
          <Text style={ui.primaryText}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

export function Ghost({label, onPress, icon, disabled, color}: {label: string; onPress: () => void; icon?: IconName; disabled?: boolean; color?: string}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{disabled: !!disabled}}
      disabled={disabled}
      style={({pressed}) => [ui.ghost, {flexDirection: 'row', gap: 8}, pressed && {backgroundColor: colors.brandSoft}, disabled && {opacity: 0.5}]}
      onPress={onPress}
    >
      {icon && <Icon name={icon} size={20} color={color || colors.brand} />}
      <Text style={[ui.ghostText, !!color && {color}]}>{label}</Text>
    </Pressable>
  );
}

export function Chip({on, label, onPress, role = 'button'}: {on: boolean; label: string; onPress: () => void; role?: 'button' | 'radio' | 'checkbox'}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={role === 'button' ? {selected: on} : {checked: on}}
      onPress={onPress}
      style={[ui.chip, on && ui.chipOn]}
    >
      <Text style={{color: on ? colors.onBrand : colors.text, fontWeight: '700'}}>{label}</Text>
    </Pressable>
  );
}

export function Check({on, label, onPress}: {on: boolean; label: ReactNode; onPress: () => void}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{checked: on}}
      onPress={onPress}
      style={{flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 44}}
    >
      <Icon name={on ? 'checkbox' : 'square-outline'} size={26} />
      <Text style={[ui.copy, {color: colors.text, flex: 1}]}>{label}</Text>
    </Pressable>
  );
}

const tones = {
  ok: {icon: 'checkmark-circle', color: colors.ok},
  warn: {icon: 'alert-circle', color: colors.warn},
  danger: {icon: 'close-circle', color: colors.danger},
} as const;
/** Aviso do resultado de uma ação: cor, ícone e texto (nunca só a cor). */
export function Notice({tone, text, retry}: {tone: keyof typeof tones; text: string; retry?: () => void}) {
  const t = tones[tone];
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{backgroundColor: colors.surface, borderColor: t.color, borderWidth: 1, borderRadius: 14, padding: 14, gap: 12}}
    >
      <View style={{flexDirection: 'row', gap: 10, alignItems: 'center'}}>
        <Icon name={t.icon} color={t.color} size={24} />
        <Text style={{flex: 1, color: t.color, fontSize: 15, lineHeight: 21, fontWeight: '600'}}>{text}</Text>
      </View>
      {retry && <Ghost label="Tentar de novo" icon="refresh" onPress={retry} />}
    </View>
  );
}

/** Lista vazia: diz o que falta e, quando existe, o próximo passo. */
export function Empty({icon, title, text, children}: {icon: IconName; title: string; text?: string; children?: ReactNode}) {
  return (
    <View style={[ui.card, {alignItems: 'center', paddingVertical: 28, gap: 10}]}>
      <View style={{width: 56, height: 56, borderRadius: 28, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center'}}>
        <Icon name={icon} size={28} />
      </View>
      <Text style={[ui.h2, {textAlign: 'center'}]}>{title}</Text>
      {!!text && <Text style={[ui.copy, {textAlign: 'center'}]}>{text}</Text>}
      {!!children && <View style={{alignSelf: 'stretch', gap: 10, marginTop: 6}}>{children}</View>}
    </View>
  );
}

export function Loading({label = 'Carregando…'}: {label?: string}) {
  return (
    <View style={{alignItems: 'center', gap: 12, paddingVertical: 48}}>
      <ActivityIndicator size="large" color={colors.brand} />
      <Text style={ui.copy}>{label}</Text>
    </View>
  );
}
