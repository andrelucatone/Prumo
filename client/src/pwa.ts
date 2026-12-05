// PWA do Prumo: manifesto, service worker e instalação na tela inicial.
//
// O manifesto e o service worker são arquivos reais copiados para
// `dist/assets/` no build (ver client/build.mjs); aqui eles são ligados
// por URL relativa, porque os ícones referenciados dentro do manifesto
// precisam resolver ao lado dele. Como reforço, um manifesto equivalente
// é injetado via blob com os ícones empacotados pelo bundle — se um dos
// caminhos falhar, o outro sustenta a instalação.

import icon192Url from "./pwa/icon-192.png";
import icon512Url from "./pwa/icon-512.png";
import iconMaskableUrl from "./pwa/icon-maskable-512.png";
import appleTouchIconUrl from "./pwa/apple-touch-icon.png";

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

function notifyInstallListeners() {
  installListeners.forEach((cb) => cb());
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    notifyInstallListeners();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    notifyInstallListeners();
  });
}

export function subscribeInstall(cb: () => void): () => void {
  installListeners.add(cb);
  return () => {
    installListeners.delete(cb);
  };
}

export function getDeferredPrompt(): BeforeInstallPromptEvent | null {
  return deferredPrompt;
}

export async function promptInstall(): Promise<boolean> {
  if (!deferredPrompt) return false;
  await deferredPrompt.prompt();
  const choice = await deferredPrompt.userChoice;
  if (choice.outcome === "accepted") {
    deferredPrompt = null;
    notifyInstallListeners();
    return true;
  }
  return false;
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    nav.standalone === true
  );
}

export function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function upsertLink(rel: string, href: string): void {
  let el = document.head.querySelector<HTMLLinkElement>(
    `link[rel="${rel}"][data-pwa]`,
  );
  if (!el) {
    el = document.createElement("link");
    el.rel = rel;
    el.setAttribute("data-pwa", "");
    document.head.appendChild(el);
  }
  el.href = href;
}

export function initPwa(): void {
  if (typeof document === "undefined") return;

  // Ícone da aba e da tela inicial do iPhone, com as URLs reais do bundle.
  upsertLink("icon", icon192Url);
  upsertLink("apple-touch-icon", appleTouchIconUrl);

  // Manifesto: primeiro o arquivo real servido ao lado dos ícones; se ele
  // não responder (algum caminho de hospedagem), o blob com os ícones do
  // bundle entra como reforço.
  const manifestLink = document.createElement("link");
  manifestLink.rel = "manifest";
  document.head.appendChild(manifestLink);
  void (async () => {
    try {
      const res = await fetch("./assets/manifest.webmanifest", {
        method: "HEAD",
      });
      if (res.ok) {
        manifestLink.href = "./assets/manifest.webmanifest";
        return;
      }
    } catch {
      // sem rede ou hospedagem sem o arquivo: cai para o blob abaixo
    }
    const manifest = {
      name: "Prumo — Controle Financeiro",
      short_name: "Prumo",
      description:
        "Você no controle do seu dinheiro: resumo do mês, lançamentos, contas fixas e caixinhas.",
      lang: "pt-BR",
      start_url: ".",
      scope: ".",
      display: "standalone",
      orientation: "portrait",
      background_color: "#000000",
      theme_color: "#000000",
      icons: [
        { src: icon192Url, sizes: "192x192", type: "image/png", purpose: "any" },
        { src: icon512Url, sizes: "512x512", type: "image/png", purpose: "any" },
        {
          src: iconMaskableUrl,
          sizes: "512x512",
          type: "image/png",
          purpose: "maskable",
        },
      ],
    };
    const blob = new Blob([JSON.stringify(manifest)], {
      type: "application/manifest+json",
    });
    manifestLink.href = URL.createObjectURL(blob);
  })();

  // Service worker: o arquivo (client/src/pwa/sw.js) fica pronto no
  // código-fonte, mas não é registrado nesta hospedagem — a Muse serve os
  // assets sob /assets/, fora do escopo que um service worker precisaria
  // controlar, e o cliente é montado a partir de um único bundle JS. Na
  // hospedagem própria (domínio do Prumo), basta publicar o sw.js na raiz
  // e registrar "/sw.js" para ligar o cache offline.
}
