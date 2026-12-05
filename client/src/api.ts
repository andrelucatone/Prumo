// Typed RPC client. Types come straight from `server/src/actions.ts` — no
// codegen. `createActionClient` returns a proxy that POSTs `{action, args}`
// to `./actions` and returns the typed response.
//
// The session token (login) is kept in localStorage and injected into
// every call by the wrapper below, so the screens just call the finance
// actions and the server knows which account is asking.

import type { Actions } from "../../server/src/actions";
import { createActionClient } from "@hatch/space-sdk/client";

const TOKEN_KEY = "cfw-session-token";

// "Lembrar login": com a opção marcada, o token fica no localStorage e a
// pessoa continua logada nas próximas aberturas; sem marcar, fica só no
// sessionStorage e some quando a aba/navegador fecha.
export function getStoredToken(): string | null {
  try {
    return (
      window.localStorage.getItem(TOKEN_KEY) ??
      window.sessionStorage.getItem(TOKEN_KEY)
    );
  } catch {
    return null;
  }
}

export function storeToken(token: string | null, remember = true): void {
  try {
    window.localStorage.removeItem(TOKEN_KEY);
    window.sessionStorage.removeItem(TOKEN_KEY);
    if (!token) return;
    if (remember) window.localStorage.setItem(TOKEN_KEY, token);
    else window.sessionStorage.setItem(TOKEN_KEY, token);
  } catch {
    // armazenamento indisponível: a sessão vale só para esta abertura
  }
}

type RawApi = ReturnType<typeof createActionClient<typeof Actions>>;
const rawApi: RawApi = createActionClient<typeof Actions>();

// Injects `token` into every action call (server actions that don't take
// a token simply ignore the extra field).
export const api: RawApi = new Proxy(rawApi, {
  get(target, prop, receiver) {
    const value = Reflect.get(target, prop, receiver);
    if (typeof value !== "function") return value;
    return (args?: Record<string, unknown>) =>
      (value as (a: Record<string, unknown>) => unknown).call(target, {
        ...(args ?? {}),
        token: getStoredToken() ?? "",
      });
  },
});

export type { ApiRequest, ApiResponse } from "@hatch/space-sdk/client";
