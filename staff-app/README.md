# Vinha Equipe

App único da Vinha para a equipe dos ministérios: secretaria, recepção, liderança e pastores. Ele é publicado uma vez, nas contas de loja da Vinha. Cada pessoa entra com a conta do painel, escolhe o ministério e a igreja e vê só o que o acesso dela permite. Quem confere as permissões é sempre o servidor.

## O que faz nesta versão

- **Validar entrada:** lê o QR Code de ingressos pagos, inscrições gratuitas e retiradas de vendas. Mostra "liberada", "já registrada" ou "não liberar", com vibração e contador. Sem internet, usa a lista baixada do evento, guarda as entradas no aparelho e envia quando a conexão volta; o mesmo QR lido em dois aparelhos aparece em "Confira".
- **Cadastrar visitante:** vai para Pessoas como Visitante e mostra quem chegou nos últimos 7 dias.
- **Kids:** recepção com QR Code, abrir e encerrar a sessão, crianças por sala, chamar o responsável (aplicativo, telão Holyrics, WhatsApp ou ligação, com o resultado no cartão da criança), configuração do telão, totem de entrada (registrado em Kids › Estações no painel) e configuração de salas, turmas, equipe e sessões.
- **Enviar push:** título, mensagem, imagem, igrejas e públicos, agora ou agendado. O envio imediato pede confirmação com o alcance. Repetição e filtros por idade ficam no painel.
- **Etiquetas do Kids (Android):** em Kids › Recepção › Impressora de etiquetas. Imprime a etiqueta da criança e, na entrada sem reserva, o comprovante do responsável. Aceita impressoras térmicas Bluetooth pareadas: bobina de 58 ou 80 mm (ESC/POS) e etiquetas 50×30, 60×40 e 100×50 mm (TSPL, 203 dpi). Impressoras que só funcionam no aplicativo do fabricante não servem.

O código da impressora fica em `modules/vinha-printer`. Mudança nele exige nova versão em `package.json` e um APK novo.

## Publicação

No GitHub, em Actions › **Vinha Equipe**: `gerar-teste` gera o APK e mostra o link; `atualizar` envia telas e textos para quem já instalou. Ícone, tela de abertura do sistema e permissões exigem um APK novo.

## Configuração

Variáveis no EAS (nunca no repositório): `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `EXPO_PROJECT_ID`, `STAFF_ANDROID_APPLICATION_ID` e `STAFF_IOS_BUNDLE_IDENTIFIER`.

```
npm install
npx expo run:android            # aparelho ou emulador (Android Studio)
eas build --profile preview --platform all
eas build --profile production --platform all && eas submit --profile production --platform all
```

O app chama a mesma API do painel (`https://app.vinhaigrejas.com.br`) com `Authorization: Bearer <sessão>` e `x-vinha-tenant: <ministério>`. Sem cookie, o servidor aceita o token, e o banco aplica as mesmas regras do painel web.
