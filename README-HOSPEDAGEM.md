# Prumo — código-fonte para hospedagem

Este pacote é o código-fonte completo do Prumo (Controle Financeiro Web):
tela do cliente (React), servidor (ações, contas, assinatura e webhook da
Cakto) e as migrações do banco de dados.

## Como publicar na Railway a partir do GitHub

A Railway só publica repositórios que já existem na sua conta do GitHub —
é por isso que a tela dela mostra "No repositories found": o repositório
do Prumo ainda não foi criado. O caminho é:

1. **Criar o repositório:** abra https://github.com/new, dê o nome
   `prumo`, crie como **privado** e toque em "Create repository". Não
   marque a opção de criar README/gitignore — o repositório precisa
   nascer vazio para receber estes arquivos.
2. **Enviar o código:** na página do repositório vazio, use o link
   "uploading an existing file", envie **o conteúdo deste pacote** (as
   pastas `client/` e `server/`, a pasta `drizzle/` e os arquivos da
   raiz — não a pasta `prumo/` de fora) e confirme o envio (botão
   "Commit changes").
3. **Publicar na Railway:** volte à tela "Search repositories, or paste
   a URL..." — o repositório `prumo` agora aparece na lista. Se não
   aparecer, cole o endereço do repositório (fica no formato
   `https://github.com/SEU-USUARIO/prumo`) e toque em Refresh.
4. Depois de publicar, salve o endereço público do app no painel do
   administrador do Prumo (seção "Hospedagem e lançamento") e siga os
   passos seguintes do roteiro: domínio, webhook da Cakto, compra teste
   e teste de cancelamento. O guia completo está em `HOSTING.md`.

## Observação sobre o ambiente

O código foi escrito para o ambiente da Muse (o pacote
`@hatch/space-sdk` aparece como dependência local em `package.json`).
Ao montar a hospedagem definitiva, esse pacote precisa ser substituído
pelo servidor autônomo equivalente; a lógica do app (telas, regras de
assinatura, webhook e banco) é esta que está neste pacote.
