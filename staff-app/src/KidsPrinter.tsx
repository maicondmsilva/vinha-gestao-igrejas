import {useCallback, useEffect, useState} from 'react';
import {Image, Linking, ScrollView, Text, View} from 'react-native';
import {labelPapers, type LabelPaper} from '../../shared/kids-label.ts';
import {
  canPrint,
  pairedPrinters,
  previewLabel,
  printError,
  printKids,
  printTest,
  savePrinter,
  usePrinter,
  type PairedPrinter,
  type PrinterSetup,
} from './printer';
import {colors, ui} from './theme';
import {Check, Chip, Empty, Ghost, Header, Loading, Notice, Primary, useBack, usePad} from './parts';

/** Recepção Kids › Impressora de etiquetas: escolha, papel, prévia e teste. Vale para este aparelho. */
export default function KidsPrinter({unitName, back}: {unitName: string; back: () => void}) {
  const pad = usePad(),
    setup = usePrinter();
  const [found, setFound] = useState<PairedPrinter[] | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [image, setImage] = useState<{uri: string; ratio: number} | null>(null);
  useBack(back);
  const load = useCallback(() => {
    setError('');
    setFound(null);
    pairedPrinters()
      .then(setFound)
      .catch((e) => {
        setFound([]);
        setError(printError(e));
      });
  }, []);
  useEffect(() => {
    if (canPrint) load();
  }, [load]);
  const paper = setup?.paper,
    care = setup?.care;
  useEffect(() => {
    if (!paper) return setImage(null);
    let live = true;
    previewLabel(paper, !!care)
      .then((i) => live && setImage(i))
      .catch(() => live && setImage(null));
    return () => {
      live = false;
    };
  }, [paper, care]);
  const change = (c: Partial<PrinterSetup>) => {
    setNotice('');
    setError('');
    if (setup) savePrinter({...setup, ...c});
  };
  async function test() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await printTest();
      setNotice('Teste enviado. Se saiu em branco ou com símbolos, troque o papel abaixo e teste de novo.');
    } catch (e) {
      setError(printError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{flex: 1}}>
      <Header over={unitName} title="Impressora de etiquetas" back={back} />
      <ScrollView contentContainerStyle={pad}>
        {!canPrint ? (
          <Empty
            icon="print-outline"
            title="Disponível no Android"
            text="A impressão por Bluetooth funciona em celulares e tablets Android, com a versão mais nova do Vinha Equipe."
          />
        ) : (
          <>
            {!!error && <Notice tone="danger" text={error} />}
            {!!notice && <Notice tone="ok" text={notice} />}
            <View style={[ui.card, {gap: 12}]}>
              <Text style={ui.h2}>Escolha a impressora</Text>
              <Text style={ui.copy}>Aparecem aqui os aparelhos já pareados com este celular. Ligue a impressora e pareie nas configurações de Bluetooth.</Text>
              {!found ? (
                <Loading label="Buscando aparelhos pareados…" />
              ) : (
                <View accessibilityRole="radiogroup" style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
                  {found.map((p) => (
                    <Chip
                      key={p.address}
                      role="radio"
                      on={setup?.address === p.address}
                      label={p.name}
                      onPress={() => {
                        setNotice('');
                        setError('');
                        savePrinter({...(setup || {paper: 'roll58', care: false, receipt: true, auto: true}), ...p});
                      }}
                    />
                  ))}
                  {!found.length && !error && <Text style={ui.copy}>Nenhum aparelho pareado.</Text>}
                </View>
              )}
              <Ghost
                label="Abrir Bluetooth do celular"
                icon="bluetooth"
                onPress={() => void Linking.sendIntent('android.settings.BLUETOOTH_SETTINGS').catch(() => undefined)}
              />
              <Ghost label="Atualizar lista" icon="refresh" onPress={load} />
            </View>
            {setup && (
              <>
                <View style={[ui.card, {gap: 12}]}>
                  <Text style={ui.h2}>Papel</Text>
                  <View accessibilityRole="radiogroup" style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
                    {(Object.keys(labelPapers) as LabelPaper[]).map((k) => (
                      <Chip key={k} role="radio" on={setup.paper === k} label={labelPapers[k].label} onPress={() => change({paper: k})} />
                    ))}
                  </View>
                  {image && (
                    <View style={{backgroundColor: colors.bg, borderRadius: 14, padding: 14}}>
                      <Image
                        accessibilityLabel="Prévia da etiqueta da criança"
                        source={{uri: image.uri}}
                        style={{width: '100%', aspectRatio: image.ratio, borderRadius: 6}}
                        resizeMode="contain"
                      />
                    </View>
                  )}
                </View>
                <View style={[ui.card, {gap: 8}]}>
                  <Text style={ui.h2}>O que imprimir</Text>
                  <Check on={setup.auto} label="Imprimir sozinha ao registrar a entrada" onPress={() => change({auto: !setup.auto})} />
                  <Check
                    on={setup.receipt}
                    label="Comprovante para o responsável, quando a entrada é sem reserva"
                    onPress={() => change({receipt: !setup.receipt})}
                  />
                  <Check on={setup.care} label="Mostrar alergias e cuidados por extenso na etiqueta" onPress={() => change({care: !setup.care})} />
                  <Text style={[ui.copy, {fontSize: 14}]}>
                    Desligado, a etiqueta avisa que há cuidados sem dizer quais. Ligado, qualquer pessoa perto da criança consegue ler.
                  </Text>
                </View>
                <Primary label="Imprimir teste" icon="print-outline" busy={busy} onPress={() => void test()} />
                <Ghost label="Remover impressora deste aparelho" color={colors.danger} onPress={() => savePrinter(null)} />
              </>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** Depois da entrada: imprime sozinha (se estiver ligado) e mostra o resultado. A entrada vale mesmo se a impressão falhar. */
export function KidsPrintCard({org, unit, attendance, child, code}: {org: string; unit: string; attendance: string; child: string; code?: string}) {
  const setup = usePrinter();
  const [state, setState] = useState<'idle' | 'busy' | 'ok' | 'fail'>('idle'),
    [text, setText] = useState('');
  const print = useCallback(async () => {
    setState('busy');
    try {
      await printKids(org, unit, attendance, code);
      setState('ok');
    } catch (e) {
      setText(printError(e));
      setState('fail');
    }
  }, [org, unit, attendance, code]);
  useEffect(() => {
    if (setup?.auto) void print();
    // Só ao registrar a entrada: mudar a configuração depois não imprime de novo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!canPrint || !setup) return null;
  return (
    <View style={[ui.card, {gap: 10}]}>
      <Text style={ui.h2}>Etiqueta de {child.split(' ')[0]}</Text>
      {state === 'fail' && <Notice tone="warn" text={text + ' A entrada já está registrada.'} />}
      {state === 'ok' && <Text style={ui.copy}>Enviada para {setup.name}.</Text>}
      <Primary label={state === 'idle' ? 'Imprimir' : 'Imprimir de novo'} icon="print-outline" busy={state === 'busy'} onPress={() => void print()} />
    </View>
  );
}
