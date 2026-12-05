// Client bundle for the space.
//
// Bundling is owned by the SDK so every space produces an identical
// production-mode React bundle. See @hatch/space-sdk/build for the
// canonical Bun.build() configuration (entrypoint, outdir, NODE_ENV
// define, asset naming, tailwind plugin).

import { cp } from "node:fs/promises";
import { buildClient } from "@hatch/space-sdk/build";

await buildClient();

// PWA: o manifesto precisa existir como arquivo real ao lado dos demais
// assets do dist (o navegador o busca por URL), e os ícones que ele
// referencia precisam estar lá com os nomes exatos do manifesto — os
// imports do bundle ganham hash no nome, então os ícones são copiados
// também com o nome puro. O service worker (client/src/pwa/sw.js) NÃO é
// copiado: a hospedagem da Muse monta o cliente a partir de um único
// bundle JS e rejeita um segundo arquivo .js no dist — ele fica no
// código-fonte para ser publicado na raiz quando o app for hospedado no
// domínio próprio. Uma falha aqui não pode derrubar o build do app.
try {
  await cp(
    "./client/src/pwa/manifest.webmanifest",
    "./client/dist/assets/manifest.webmanifest",
  );
  for (const icon of [
    "icon-192.png",
    "icon-512.png",
    "icon-maskable-512.png",
    "apple-touch-icon.png",
  ]) {
    await cp(`./client/src/pwa/${icon}`, `./client/dist/assets/${icon}`);
  }
} catch (err) {
  console.warn("PWA: manifesto/ícones não copiados para o dist:", err);
}
