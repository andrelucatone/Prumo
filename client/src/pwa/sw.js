// Service worker do Prumo (PWA).
// Estratégia conservadora: só intercepta GET da mesma origem. As chamadas
// da API são POST e nunca passam por aqui, então nenhum dado financeiro
// fica guardado no aparelho — o cache guarda só a casca do app (HTML, JS,
// CSS e ícones) para a abertura ser rápida e funcionar com conexão ruim.
// Navegações: rede primeiro, com o cache como reserva offline.
// Arquivos estáticos: cache primeiro (os nomes têm hash, mudam a cada
// versão publicada).
const CACHE = "prumo-v1";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          const cache = await caches.open(CACHE);
          await cache.put(request, fresh.clone());
          return fresh;
        } catch {
          const cached = await caches.match(request);
          if (cached) return cached;
          throw new Error("offline sem cópia da página");
        }
      })(),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      const fresh = await fetch(request);
      if (fresh.ok) {
        const cache = await caches.open(CACHE);
        await cache.put(request, fresh.clone());
      }
      return fresh;
    })(),
  );
});
