# Vinha Equipe

App único da Vinha para a equipe dos ministérios: secretaria, recepção, liderança e pastores. Ele é publicado uma vez, nas contas de loja da Vinha. Cada pessoa entra com a conta do painel, escolhe o ministério e a igreja e vê só o que o acesso dela permite. Quem confere as permissões é sempre o servidor.

## O que faz nesta versão

- **Validar entrada:** lê o QR Code de ingressos pagos, inscrições gratuitas e retiradas de vendas. Mostra "liberada", "já registrada" ou "não liberar", com vibração e contador. Falha de internet aparece como "não foi possível conferir", nunca como ingresso inválido.
- **Cadastrar visitante:** vai para Pessoas como Visitante e mostra quem chegou nos últimos 7 dias.
- **Kids:** recepção com QR Code, abrir e encerrar a sessão, crianças por sala, chamar o responsável, totem de entrada (registrado em Kids › Estações no painel) e configuração de salas, turmas, equipe e sessões.
- **Enviar push:** título, mensagem, imagem, igrejas e públicos, agora ou agendado. O envio imediato pede confirmação com o alcance. Repetição e filtros por idade ficam no painel.

Próximas versões: impressão de etiquetas por Bluetooth e validação sem internet.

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
