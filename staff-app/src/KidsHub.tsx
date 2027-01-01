import {useState} from 'react';
import {Pressable, Text, View} from 'react-native';
import {colors} from './theme';
import {Header, useBack} from './parts';
import type {Unit} from './api';
import KidsReception from './KidsReception';
import KidsBoard from './KidsBoard';
import KidsSetupScreen from './KidsSetupScreen';
import KidsKiosk from './KidsKiosk';
import KidsPrinter from './KidsPrinter';

type Tab = 'reception' | 'rooms' | 'setup';

/** Vinha Equipe › Kids: uma entrada só, com Recepção (QR), Salas e Configurar (coordenação). */
export default function KidsHub({
  org,
  unit,
  canOperate,
  canConfigure,
  canStation,
  back,
}: {
  org: string;
  unit: Unit;
  canOperate: boolean;
  canConfigure: boolean;
  canStation: boolean;
  back: () => void;
}) {
  const tabs: [Tab, string][] = [
    ...(canOperate
      ? ([
          ['reception', 'Recepção'],
          ['rooms', 'Salas'],
        ] as [Tab, string][])
      : []),
    ...(canConfigure ? ([['setup', 'Configurar']] as [Tab, string][]) : []),
  ];
  const [tab, setTab] = useState<Tab>(tabs[0]?.[0] || 'setup'),
    [kiosk, setKiosk] = useState(false),
    [printer, setPrinter] = useState(false);
  // No totem o aparelho está com as famílias: o botão voltar do Android não sai da tela.
  useBack(() => (printer ? setPrinter(false) : !kiosk && back()));
  // O totem ocupa a tela toda, sem as abas: Configurar e Início ficam fora do alcance das famílias.
  if (kiosk) return <KidsKiosk org={org} unit={unit.id} unitName={unit.name} canStation={canStation} exit={() => setKiosk(false)} />;
  if (printer) return <KidsPrinter unitName={unit.name} back={() => setPrinter(false)} />;
  return (
    <View style={{flex: 1}}>
      <Header over={unit.name} title="Kids" back={back}>
        {tabs.length > 1 && (
          <View accessibilityRole="tablist" style={{flexDirection: 'row', backgroundColor: colors.brand, borderRadius: 14, padding: 4}}>
            {tabs.map(([k, l]) => (
              <Pressable
                key={k}
                accessibilityRole="tab"
                accessibilityState={{selected: tab === k}}
                onPress={() => setTab(k)}
                style={{
                  flex: 1,
                  minHeight: 44,
                  borderRadius: 10,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: tab === k ? colors.surface : 'transparent',
                }}
              >
                <Text style={{color: tab === k ? colors.brandDark : colors.onBrand, fontSize: 15, fontWeight: '800'}}>{l}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </Header>
      {tab === 'reception' ? (
        <KidsReception org={org} unit={unit} openKiosk={() => setKiosk(true)} openPrinter={() => setPrinter(true)} />
      ) : tab === 'rooms' ? (
        <KidsBoard org={org} unit={unit} />
      ) : (
        <KidsSetupScreen org={org} unit={unit} />
      )}
    </View>
  );
}
