import {Pressable, StyleSheet, Text, View} from 'react-native';
import {formatRegistrationField} from '../../shared/brazil-registration';
import {registrationSteps} from '../../shared/login-rules';
import {memberFields, type MemberProfile} from '../../shared/member-profile';
import {onBrand} from './experience-model';

type Palette = {surface: string; text: string; muted: string; line: string; brand: string; accent?: string};
const label = Object.fromEntries(memberFields) as Record<string, string>;

/**
 * "Meu perfil": o membro vê os próprios dados (o cadastro aprovado pela igreja ou, se ainda em análise,
 * o que enviou) e toca em "Editar meus dados" para abrir o formulário. A alteração segue para a igreja conferir.
 */
export default function ProfileSummary({
  profile,
  churchName,
  palette: p,
  onEdit,
}: {
  profile: MemberProfile | null;
  churchName: string;
  palette: Palette;
  onEdit: () => void;
}) {
  const pending = profile?.requests.find((r) => r.status === 'pending');
  const lastRefused = [...(profile?.requests || [])].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  const data: Record<string, string> = {...(profile?.profile || {}), ...(pending?.payload || {})};
  const ac = p.accent || p.brand;
  const value = (k: string) => {
    const v = String(data[k] || '').trim();
    if (!v) return '';
    if (k === 'birth_date' && /^\d{4}-\d\d-\d\d$/.test(v)) return v.split('-').reverse().join('/');
    return formatRegistrationField(k, v);
  };
  return (
    <View>
      {pending ? (
        <View style={[s.status, {borderColor: ac}]}>
          <Text style={{color: p.text, fontWeight: '800'}}>Alteração em análise</Text>
          <Text style={{color: p.muted, marginTop: 2}}>A igreja está conferindo o que você enviou. Os dados abaixo já mostram o que você mandou.</Text>
        </View>
      ) : lastRefused?.status === 'rejected' && lastRefused.reason ? (
        <View style={[s.status, {borderColor: '#c0563f'}]}>
          <Text style={{color: p.text, fontWeight: '800'}}>A igreja pediu um ajuste</Text>
          <Text style={{color: p.muted, marginTop: 2}}>{lastRefused.reason}</Text>
        </View>
      ) : null}
      <View style={[s.card, {backgroundColor: p.surface, borderColor: p.line}]}>
        <Text style={[s.section, {color: p.muted}]}>MINHA IGREJA</Text>
        <Text style={{color: p.text, fontSize: 16, fontWeight: '700'}}>{churchName || 'Não informada'}</Text>
      </View>
      {registrationSteps.map((step) => {
        const fields = step.fields.filter((f) => f !== 'complement' || value(f));
        return (
          <View key={step.key} style={[s.card, {backgroundColor: p.surface, borderColor: p.line}]}>
            <Text style={[s.section, {color: p.muted}]}>{step.title.toUpperCase()}</Text>
            {fields.map((f) => (
              <View key={f} style={[s.row, {borderBottomColor: p.line}]}>
                <Text style={{color: p.muted, fontSize: 13}}>{label[f] || f}</Text>
                <Text
                  style={{color: value(f) ? p.text : p.muted, fontSize: 15, fontWeight: value(f) ? '600' : '400', fontStyle: value(f) ? 'normal' : 'italic'}}
                >
                  {value(f) || 'Não informado'}
                </Text>
              </View>
            ))}
          </View>
        );
      })}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{disabled: !!pending}}
        disabled={!!pending}
        onPress={onEdit}
        style={[s.edit, {backgroundColor: ac, opacity: pending ? 0.5 : 1}]}
      >
        <Text style={{color: onBrand(ac), fontWeight: '900', fontSize: 16}}>{pending ? 'Aguardando a igreja' : 'Editar meus dados'}</Text>
      </Pressable>
      <Text style={{color: p.muted, fontSize: 13, marginTop: 6, textAlign: 'center'}}>As alterações são conferidas pela secretaria da igreja.</Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: {borderWidth: 1, borderRadius: 16, padding: 16, marginBottom: 12},
  section: {fontSize: 12, fontWeight: '800', letterSpacing: 1.2, marginBottom: 8},
  row: {paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, gap: 2},
  status: {borderWidth: 1, borderLeftWidth: 4, borderRadius: 12, padding: 12, marginBottom: 12},
  edit: {borderRadius: 16, minHeight: 52, alignItems: 'center', justifyContent: 'center', marginTop: 4},
});
