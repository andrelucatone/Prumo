# Prumo — guia de hospedagem e lançamento

Roteiro para tirar o Prumo da hospedagem interna da Muse e colocá-lo no
ar para vender, com a Cakto liberando e bloqueando as contas sozinha.
O mesmo roteiro aparece, com caixas para marcar, no **painel do
administrador** (seção "Hospedagem e lançamento") — o andamento marcado
lá fica salvo.

## O que já está pronto no app

- Contas individuais com login e "Lembrar login"; conta nova nasce
  bloqueada (sem período gratuito).
- Assinatura de R$ 19,90/mês vendida na Cakto; link de checkout já salvo:
  `https://pay.cakto.com.br/mnwnz5h_1417786` (editável no painel do
  administrador).
- Painel do administrador somente na conta `andrelucatoneagenda@gmail.com`.
- Lógica do webhook pronta e testável pelo simulador do painel: o app
  recebe o evento, acha o cliente pelo e-mail da compra e ativa, cancela
  ou bloqueia a conta, registrando tudo em "Eventos do webhook".
- PWA (manifesto e ícones) pronto; o service worker
  (`client/src/pwa/sw.js`) entra no ar nesta hospedagem (passo 2).

## Passo 1 — Criar o repositório do Prumo no GitHub

A Railway só publica repositórios que já existem na conta do GitHub
conectada. Como o repositório do Prumo ainda não foi criado, a tela
"Search repositories, or paste a URL..." mostra **"No repositories
found"** — não existe um link pronto para colar; o link nasce quando o
repositório é criado.

1. No **painel do administrador** do Prumo (seção "Hospedagem e
   lançamento"), toque em **Baixar o código do Prumo (.zip)**: é o
   código-fonte completo que vai para o repositório.
2. Abra https://github.com/new, crie um repositório **privado** chamado
   `prumo` e **não** marque a opção de criar README/gitignore (ele
   precisa nascer vazio).
3. Na página do repositório vazio, use "uploading an existing file" e
   envie o **conteúdo** do pacote baixado (as pastas `client/` e
   `server/`, a pasta `drizzle/` e os arquivos da raiz — não a pasta
   `prumo/` de fora). Confirme com "Commit changes". O pacote traz um
   `README-HOSPEDAGEM.md` com este mesmo passo a passo.
4. Volte ao painel do administrador e salve o endereço do repositório
   no campo **Link do repositório** — ele fica no formato
   `https://github.com/SEU-USUARIO/prumo` e é o link que a Railway pede.

## Passo 2 — Publicar na Railway

1. Na Railway (conta criada, plano Hobby, US$ 5/mês), abra a tela de
   novo projeto: o repositório `prumo` agora aparece na lista de
   repositórios. Se não aparecer, cole o link do repositório (salvo no
   painel) no campo "Search repositories, or paste a URL..." e toque em
   Refresh.
2. Publique o Prumo a partir desse repositório.
3. Garanta que o `sw.js` seja servido na **raiz** do endereço (ex.:
   `https://SEU-ENDERECO/sw.js`) — é isso que liga o cache offline do
   PWA; dentro da Muse ele fica desligado por limitação da hospedagem.
4. Confira se o app abre no endereço temporário da Railway.

## Passo 3 — Conectar o domínio

1. Na Railway, adicione o domínio do Prumo (ou um subdomínio, como
   `app.`) e crie os registros DNS que ela indicar no provedor do
   domínio.
2. Abra o **painel do administrador** do Prumo e salve o endereço final
   no campo **Endereço público do app** (sem barra no final). O painel
   gera na hora a URL do webhook do passo 4.

## Passo 4 — Cadastrar o webhook na Cakto

No produto da Cakto (assinatura de R$ 19,90/mês), crie o webhook com:

- **URL:** `<endereço público>/webhooks/cakto` — exatamente a URL que o
  painel do administrador mostra.
- **Segredo:** o valor de "Segredo do webhook" do painel do
  administrador. O endpoint só aceita eventos acompanhados dele.
- **Eventos:** pagamento aprovado, renovação de assinatura,
  cancelamento, reembolso e chargeback (e falha de pagamento, se a
  Cakto oferecer).

### Contrato do endpoint

O endpoint público `POST /webhooks/cakto` da versão hospedada entrega
ao app um JSON neste formato (é o mesmo contrato da ação `caktoWebhook`
e do simulador do painel):

```json
{
  "secret": "<segredo do webhook>",
  "event": "purchase_approved",
  "email": "cliente@email.com",
  "caktoCustomerId": "id do cliente na Cakto (opcional)",
  "caktoSubscriptionId": "id da assinatura na Cakto (opcional)",
  "periodEnd": "data ISO do fim do período pago (opcional)"
}
```

Como o app interpreta o campo `event`:

- **Libera/renova** (assinatura ativa até o fim do período; sem
  `periodEnd`, vale 30 dias): `purchase_approved`, `purchase.approved`,
  `payment_approved`, `subscription_created`, `subscription_activated`,
  `subscription_renewed`, `subscription_active`.
- **Cancela** (acesso vale até o fim do período já pago):
  `subscription_canceled`, `subscription_cancelled`,
  `subscription_cancellation`.
- **Bloqueia na hora**: `refund`, `refunded`, `chargeback`,
  `payment_refused`, `payment_failed`, `subscription_overdue`,
  `subscription_blocked`.
- Qualquer outro evento é só registrado no log, sem mudar a conta.

Se o nome do evento na Cakto for diferente dos acima, ajuste o nome ao
entregar o evento ao endpoint (ou peça o ajuste no app) — e confira o
resultado em "Eventos do webhook" no painel do administrador.

## Passo 5 — Compra teste

1. Crie uma conta no Prumo com **outro e-mail** (não o do administrador).
2. Na tela "Assinatura inativa", toque em assinar e pague os R$ 19,90
   pelo checkout da Cakto.
3. Confira: o acesso libera na hora e o evento aparece no painel do
   administrador, em "Eventos do webhook", com o resultado da ativação.

## Passo 6 — Teste de cancelamento e reembolso

1. Cancele a assinatura de teste na Cakto: a conta continua acessível
   só até o fim do período pago.
2. Peça o reembolso da compra teste na Cakto: o acesso bloqueia na
   hora.

Com os seis passos marcados no painel, o Prumo está no ar: é só
divulgar no Instagram @myprumo.
