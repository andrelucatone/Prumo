// Ações do Controle Financeiro Web — versão comercial.
// Contas individuais com login, assinatura (R$ 19,90/mês via Cakto) e
// webhook que libera/bloqueia o acesso automaticamente.
// Todos os valores monetários trafegam em centavos (inteiros).

import {
defineAction,
z,
type ActionsModule,
type Ctx,
} from "@hatch/space-sdk";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import * as schema from "./schema";

const kindEnum = z.enum(["entrada", "gasto"]);
const monthRe = /^\d{4}-(0[1-9]|1[0-2])$/;
const dateRe = /^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/;
const colorRe = /^#[0-9a-fA-F]{6}$/;
const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const monthArg = z.string().regex(monthRe, "Mês inválido (use AAAA-MM)");
const dateArg = z.string().regex(dateRe, "Data inválida (use AAAA-MM-DD)");
const moneyArg = z
  .number()
  .int("Valor deve ser em centavos inteiros")
  .min(1, "Valor deve ser maior que zero")
  .max(999_999_999_99, "Valor alto demais");
// O cliente injeta o token de sessão automaticamente em todas as chamadas;
// por isso ele é opcional no schema (vazio = sem sessão, e as ações
// protegidas rejeitam).
const tokenArg = z.string().max(200).default("");

const PLAN_PRICE_CENTS = 1990;
const DAY_MS = 24 * 60 * 60 * 1000;

// O administrador da loja é vinculado ao e-mail do dono: somente a conta
// registrada com este e-mail é administradora, independente da ordem de
// cadastro. Nenhuma outra conta recebe o painel administrativo.
const ADMIN_EMAIL = "andrelucatoneagenda@gmail.com";

// Link de checkout do produto na Cakto, fornecido pelo dono em
// 2026-12-05. A ação applyOwnerCheckoutUrl grava este link nas
// configurações para o botão "Assinar" da tela de assinatura apontar
// para ele; depois disso o link continua editável no painel do
// administrador (adminUpdateSettings).
const OWNER_CHECKOUT_URL = "https://pay.cakto.com.br/mnwnz5h_1417786";

// ---------- hospedagem e lançamento ----------
// Roteiro de lançamento do Prumo na hospedagem própria (o André decidiu
// começar pela hospedagem em 2026-12-05): publicar o app, conectar o
// domínio, cadastrar o webhook na Cakto e testar a compra e o
// cancelamento. As chaves são estáveis; o andamento fica salvo nas
// configurações (settings.launchStepsJson) e é marcado no painel do
// administrador.
const launchStepEnum = z.enum([
  "publicar",
  "dominio",
  "webhook",
  "compra_teste",
  "cancelamento_teste",
]);
type LaunchStepKey = z.infer<typeof launchStepEnum>;
const LAUNCH_STEP_KEYS: LaunchStepKey[] = [
  "publicar",
  "dominio",
  "webhook",
  "compra_teste",
  "cancelamento_teste",
];
const launchStepsOut = z.array(
  z.object({ step: launchStepEnum, done: z.boolean() }),
);

function parseLaunchSteps(json: string): Record<LaunchStepKey, boolean> {
  const out = {} as Record<LaunchStepKey, boolean>;
  for (const k of LAUNCH_STEP_KEYS) out[k] = false;
  try {
    const raw = JSON.parse(json) as Record<string, unknown>;
    for (const k of LAUNCH_STEP_KEYS) out[k] = raw[k] === true;
  } catch {
    // JSON inválido nas configurações: nenhum passo marcado
  }
  return out;
}

function toLaunchStepsOut(json: string): z.infer<typeof launchStepsOut> {
  const parsed = parseLaunchSteps(json);
  return LAUNCH_STEP_KEYS.map((step) => ({ step, done: parsed[step] }));
}

function normalizePublicUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

// URL pública do webhook que a Cakto chama na versão hospedada:
// <endereço público>/webhooks/cakto. Vazia enquanto o endereço público
// do app não foi salvo no painel do administrador.
function webhookPublicUrl(publicUrl: string): string {
  const base = normalizePublicUrl(publicUrl);
  return base ? `${base}/webhooks/cakto` : "";
}

const categoryOut = z.object({
  id: z.number(),
  name: z.string(),
  kind: kindEnum,
  color: z.string(),
});

const transactionOut = z.object({
  id: z.number(),
  kind: kindEnum,
  description: z.string(),
  amountCents: z.number(),
  categoryId: z.number().nullable(),
  categoryName: z.string().nullable(),
  categoryColor: z.string().nullable(),
  date: z.string(),
});

const billOut = z.object({
  id: z.number(),
  name: z.string(),
  amountCents: z.number(),
  dueDay: z.number(),
  categoryId: z.number().nullable(),
  categoryName: z.string().nullable(),
  active: z.boolean(),
  paid: z.boolean(),
  paidDate: z.string().nullable(),
  receiptId: z.number().nullable(),
  receiptFilename: z.string().nullable(),
  receiptMimeType: z.string().nullable(),
});

const jarOut = z.object({
  id: z.number(),
  name: z.string(),
  goalLabel: z.string(),
  goalCents: z.number().nullable(),
  savedCents: z.number(),
  color: z.string(),
});

const okOut = z.object({ ok: z.literal(true) });

const profileOut = z.object({
  name: z.string(),
  theme: z.enum(["escuro", "claro"]),
  hasPhoto: z.boolean(),
  photoUrl: z.string().nullable(),
  photoMimeType: z.string().nullable(),
});

const subscriptionOut = z.object({
  status: z.enum(["trial", "active", "canceled", "blocked"]),
  hasAccess: z.boolean(),
  isAdmin: z.boolean(),
  trialEndsAt: z.string().nullable(),
  currentPeriodEnd: z.string().nullable(),
  planPriceCents: z.number(),
  checkoutUrl: z.string(),
});

const sessionOut = z.object({
  token: z.string(),
  name: z.string(),
  email: z.string(),
  isAdmin: z.boolean(),
  subscription: subscriptionOut,
});

type UserRow = typeof schema.users.$inferSelect;
type ProfileRow = typeof schema.profile.$inferSelect;

// ---------- senhas e sessões ----------

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

async function passwordMatches(
  password: string,
  user: UserRow,
): Promise<boolean> {
  const candidate = await hashPassword(password, user.passwordSalt);
  if (candidate.length !== user.passwordHash.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i++) {
    diff |= candidate.charCodeAt(i) ^ user.passwordHash.charCodeAt(i);
  }
  return diff === 0;
}

async function createSession(ctx: Ctx, userId: number): Promise<string> {
  const db = ctx.db<typeof schema>();
  const token = randomHex(32);
  await db.insert(schema.sessions).values({
    token,
    userId,
    expiresAt: new Date(Date.now() + 30 * DAY_MS),
  });
  return token;
}

async function userForToken(ctx: Ctx, token: string): Promise<UserRow> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({ user: schema.users })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(eq(schema.sessions.token, token));
  const row = rows[0];
  if (!row) throw new Error("Sessão inválida. Entre na sua conta de novo.");
  const sess = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.token, token));
  if (!sess[0] || sess[0].expiresAt.getTime() < Date.now()) {
    throw new Error("Sessão expirada. Entre na sua conta de novo.");
  }
  // Mantém o campo is_admin sincronizado com a regra do e-mail do dono:
  // contas antigas marcadas como admin por serem a primeira cadastrada
  // perdem a marca, e a conta do dono ganha a marca se ainda não tiver.
  const shouldBeAdmin = isAdminUser(row.user) ? 1 : 0;
  if (row.user.isAdmin !== shouldBeAdmin) {
    await db
      .update(schema.users)
      .set({ isAdmin: shouldBeAdmin })
      .where(eq(schema.users.id, row.user.id));
    row.user.isAdmin = shouldBeAdmin;
  }
  return row.user;
}

// Administrador = conta dona da loja, identificada pelo e-mail. O campo
// is_admin no banco é mantido em sincronia com esta regra (no cadastro e
// no login), mas a fonte da verdade é o e-mail.
function isAdminUser(user: UserRow): boolean {
  return user.email.trim().toLowerCase() === ADMIN_EMAIL;
}

// Acesso liberado: administrador, assinatura ativa, ou assinatura
// cancelada ainda dentro do período já pago. Não há período gratuito:
// conta nova começa bloqueada até o primeiro pagamento na Cakto.
function computeAccess(user: UserRow): boolean {
  if (isAdminUser(user)) return true;
  const now = Date.now();
  if (user.subscriptionStatus === "active") return true;
  if (user.subscriptionStatus === "canceled")
    return (
      user.currentPeriodEnd != null &&
      user.currentPeriodEnd.getTime() > now
    );
  return false;
}

async function requireAccess(ctx: Ctx, token: string): Promise<UserRow> {
  const user = await userForToken(ctx, token);
  if (!computeAccess(user)) {
    throw new Error(
      "Sua assinatura não está ativa. Renove para voltar a usar o app.",
    );
  }
  return user;
}

async function requireAdmin(ctx: Ctx, token: string): Promise<UserRow> {
  const user = await userForToken(ctx, token);
  if (!isAdminUser(user))
    throw new Error("Área restrita ao administrador da loja.");
  return user;
}

async function ensureSettings(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.id, 1));
  const existing = rows[0];
  if (existing) return existing;
  const [row] = await db
    .insert(schema.settings)
    .values({ id: 1, webhookSecret: randomHex(18) })
    .returning();
  if (!row) throw new Error("Falha ao carregar as configurações.");
  return row;
}

async function toSubscriptionOut(
  ctx: Ctx,
  user: UserRow,
): Promise<z.infer<typeof subscriptionOut>> {
  const s = await ensureSettings(ctx);
  return {
    status: user.subscriptionStatus,
    hasAccess: computeAccess(user),
    isAdmin: isAdminUser(user),
    trialEndsAt:
      user.subscriptionStatus === "trial"
        ? user.trialEndsAt.toISOString()
        : null,
    currentPeriodEnd: user.currentPeriodEnd
      ? user.currentPeriodEnd.toISOString()
      : null,
    planPriceCents: PLAN_PRICE_CENTS,
    checkoutUrl: s.caktoCheckoutUrl,
  };
}

async function toSessionOut(
  ctx: Ctx,
  user: UserRow,
  token: string,
): Promise<z.infer<typeof sessionOut>> {
  return {
    token,
    name: user.name,
    email: user.email,
    isAdmin: isAdminUser(user),
    subscription: await toSubscriptionOut(ctx, user),
  };
}

async function ensureProfile(ctx: Ctx, user: UserRow): Promise<ProfileRow> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.profile)
    .where(eq(schema.profile.userId, user.id));
  const existing = rows[0];
  if (existing) return existing;
  const [row] = await db
    .insert(schema.profile)
    .values({ userId: user.id, name: user.name })
    .returning();
  if (!row) throw new Error("Falha ao carregar o perfil.");
  return row;
}

async function toProfileOut(
  ctx: Ctx,
  row: ProfileRow,
): Promise<z.infer<typeof profileOut>> {
  return {
    name: row.name,
    theme: row.theme,
    hasPhoto: row.photoBlobKey != null,
    photoUrl: row.photoBlobKey
      ? await ctx.blobs.getUrl(row.photoBlobKey)
      : null,
    photoMimeType: row.photoMimeType,
  };
}

// ---------- importação do espaço antigo (Controle Financeiro da casa) ----------
// O André pediu para copiar tudo o que ele já tinha no espaço antigo
// "Controle Financeiro" (categorias, lançamentos, contas fixas com os
// meses pagos, caixinhas com movimentos, recibos e o perfil) para a
// conta dele aqui no Prumo — a conta do e-mail administrador. A leitura
// do espaço antigo é feita por uma tarefa do agente (spawnTask), que
// chama as ações saveLegacy* abaixo; todas gravam SOMENTE na conta do
// administrador e ignoram o que já foi importado (nomes/descrições
// repetidos), então a importação pode rodar de novo sem duplicar nada.

async function adminAccount(ctx: Ctx): Promise<UserRow> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.users)
    .where(sql`lower(${schema.users.email}) = ${ADMIN_EMAIL}`);
  const user = rows[0];
  if (!user)
    throw new Error("A conta do administrador ainda não foi cadastrada.");
  return user;
}

const legacyCountsOut = z.object({
  categories: z.number(),
  transactions: z.number(),
  bills: z.number(),
  jars: z.number(),
  receipts: z.number(),
  hasData: z.boolean(),
});

async function legacyCounts(
  ctx: Ctx,
  userId: number,
): Promise<z.infer<typeof legacyCountsOut>> {
  const db = ctx.db<typeof schema>();
  const catRows = await db
    .select({ id: schema.categories.id })
    .from(schema.categories)
    .where(eq(schema.categories.userId, userId));
  const txRows = await db
    .select({ id: schema.transactions.id })
    .from(schema.transactions)
    .where(eq(schema.transactions.userId, userId));
  const billRows = await db
    .select({ id: schema.fixedBills.id })
    .from(schema.fixedBills)
    .where(eq(schema.fixedBills.userId, userId));
  const jarRows = await db
    .select({ id: schema.jars.id })
    .from(schema.jars)
    .where(eq(schema.jars.userId, userId));
  const categories = catRows.length;
  const transactions = txRows.length;
  const bills = billRows.length;
  const jars = jarRows.length;
  let receipts = 0;
  if (billRows.length > 0) {
    const billIds = new Set(billRows.map((b) => b.id));
    const recRows = await db
      .select({ billId: schema.receipts.billId })
      .from(schema.receipts);
    receipts = recRows.filter((r) => billIds.has(r.billId)).length;
  }
  return {
    categories,
    transactions,
    bills,
    jars,
    receipts,
    hasData: categories + transactions + bills + jars > 0,
  };
}

const legacyImportIn = z.object({
  profileName: z.string().trim().max(60).default(""),
  theme: z.enum(["escuro", "claro"]).default("escuro"),
  categories: z
    .array(
      z.object({
        oldId: z.number().int(),
        name: z.string().trim().min(1).max(120),
        kind: kindEnum,
        color: z.string().regex(colorRe, "Cor inválida"),
      }),
    )
    .max(500),
  transactions: z
    .array(
      z.object({
        kind: kindEnum,
        description: z.string().trim().min(1).max(300),
        amountCents: z
          .number()
          .int()
          .min(1)
          .max(999_999_999_99),
        categoryOldId: z.number().int().nullable(),
        date: dateArg,
      }),
    )
    .max(20000),
  bills: z
    .array(
      z.object({
        oldId: z.number().int(),
        name: z.string().trim().min(1).max(120),
        amountCents: z
          .number()
          .int()
          .min(1)
          .max(999_999_999_99),
        dueDay: z.number().int().min(1).max(31),
        categoryOldId: z.number().int().nullable(),
        active: z.boolean(),
        paidMonths: z.array(monthArg).max(240),
      }),
    )
    .max(500),
  jars: z
    .array(
      z.object({
        oldId: z.number().int(),
        name: z.string().trim().min(1).max(120),
        goalLabel: z.string().trim().max(300).default(""),
        goalCents: z
          .number()
          .int()
          .min(1)
          .max(999_999_999_99)
          .nullable(),
        savedCents: z.number().int().min(0).max(999_999_999_99),
        color: z.string().regex(colorRe, "Cor inválida"),
        movements: z
          .array(
            z.object({
              amountCents: z
                .number()
                .int()
                .refine((v) => v !== 0, "Movimento não pode ser zero")
                .refine(
                  (v) => Math.abs(v) <= 999_999_999_99,
                  "Valor alto demais",
                ),
              note: z.string().trim().max(300).default(""),
              date: dateArg,
            }),
          )
          .max(500),
      }),
    )
    .max(200),
});

const legacyImportResult = z.object({
  categories: z.number(),
  transactions: z.number(),
  bills: z.number(),
  payments: z.number(),
  jars: z.number(),
  movements: z.number(),
});

const legacyImportStartOut = z.object({
  started: z.boolean(),
  alreadyImported: z.boolean(),
});

// Dispara a tarefa do agente que lê o espaço antigo e grava aqui pelas
// ações saveLegacy* (que ignoram duplicados). Pode ser chamada de novo
// para completar o que faltar: nada é duplicado. Usada pelo botão do
// painel do administrador e pelo disparo automático pós-publicação
// (runLegacyImport) — a versão anterior declarava importLegacyData como
// ação pós-publicação, mas ela exige o token de sessão do administrador,
// que o disparo automático não tem, então a cópia nunca começava.
async function startLegacyImport(
  ctx: Ctx,
  userId: number,
): Promise<z.infer<typeof legacyImportStartOut>> {
  const counts = await legacyCounts(ctx, userId);
  const message = [
    "Importação de dados entre espaços do André (tarefa única, faça tudo agora): copiar TODOS os dados do espaço antigo 'Controle Financeiro' (slug: controle-financeiro) para a conta dele no espaço 'Controle Financeiro Web / Prumo' (slug: controle-financeiro-web). Use artifact.list_actions e artifact.invoke_action.",
    "",
    "PASSO 1 — ler o espaço antigo (slug 'controle-financeiro'):",
    "- listCategories {} → categorias (guarde id, name, kind, color de cada uma).",
    "- listJars {} → caixinhas; para cada uma, listJarMovements { jarId, limit: 100 } → movimentos.",
    "- getProfile {} → nome do perfil (name), tema (theme) e, se hasPhoto for true, photoUrl e photoMimeType.",
    "- Lançamentos e meses pagos de TODOS os meses: chame listTransactions { month } e listFixedBills { month } para cada mês de 2024-01 até 2027-12 (formato AAAA-MM), mês a mês. Junte os lançamentos de todos os meses sem repetir o mesmo id. A lista de contas fixas é a mesma em qualquer mês; para cada conta, paidMonths = meses em que ela veio com paid=true.",
    "- Para cada conta fixa, listReceiptsByBill { billId } → recibos guardados (id, month, paidDate, filename, mimeType).",
    "",
    "PASSO 2 — gravar os dados estruturados: chame a ação saveLegacyImport do slug 'controle-financeiro-web' com o payload { profileName, theme, categories: [{ oldId, name, kind, color }], transactions: [{ kind, description, amountCents, categoryOldId, date }], bills: [{ oldId, name, amountCents, dueDay, categoryOldId, active, paidMonths }], jars: [{ oldId, name, goalLabel, goalCents, savedCents, color, movements: [{ amountCents, note, date }] }] }. categoryOldId é o id da categoria NO espaço antigo (null quando não houver). NÃO inclua arquivos de recibo nem a foto neste payload. Faça este passo mesmo se algum arquivo dos passos 3 e 4 não puder ser baixado.",
    "",
    "PASSO 3 — foto de perfil: se hasPhoto for true, baixe o arquivo de photoUrl para um caminho local (ex.: /tmp/perfil-prumo.jpg) e chame a ação saveLegacyProfilePhoto do slug 'controle-financeiro-web' com { filename: 'foto-perfil', mimeType: photoMimeType, dataBase64: { \"$file\": \"<caminho local>\" } }.",
    "",
    "PASSO 4 — recibos: para cada recibo de cada conta fixa, chame getReceiptUrl { receiptId } no slug antigo, baixe o arquivo da url retornada para um caminho local e chame a ação saveLegacyReceiptFile do slug 'controle-financeiro-web' com { billName: nome exato da conta fixa, month, paidDate, filename, mimeType, dataBase64: { \"$file\": \"<caminho local>\" } }.",
    "",
    "Se alguma chamada falhar, tente de novo uma vez. A importação ignora duplicados, então repetir um passo não duplica dados. Ao terminar, resuma quantos itens de cada tipo foram copiados e qualquer arquivo que não conseguiu baixar.",
  ].join("\n");
  const res = await ctx.agent.spawnTask(message, {
    expectsAction: "saveLegacyImport",
    dedupeKey: "legacy-import-controle-financeiro-v2",
  });
  if (!res.ok)
    throw new Error(
      "Não foi possível iniciar a importação agora. Tente de novo em alguns instantes.",
    );
  return { started: true, alreadyImported: counts.hasData };
}

// ---------- webhook da Cakto ----------

const ACTIVATE_EVENTS = new Set([
  "purchase_approved",
  "purchase.approved",
  "payment_approved",
  "subscription_created",
  "subscription_activated",
  "subscription_renewed",
  "subscription_active",
]);

const CANCEL_EVENTS = new Set([
  "subscription_canceled",
  "subscription_cancelled",
  "subscription_cancellation",
]);

const BLOCK_EVENTS = new Set([
  "refund",
  "refunded",
  "chargeback",
  "payment_refused",
  "payment_failed",
  "subscription_overdue",
  "subscription_blocked",
]);

// Aplica um evento de pagamento/assinatura à conta do cliente (achado pelo
// e-mail) e registra o evento. É a mesma lógica que o endpoint público
// /webhooks/cakto da versão hospedada executa.
async function applyWebhookEvent(
  ctx: Ctx,
  input: {
    eventType: string;
    email: string;
    source: string;
    caktoCustomerId?: string | null;
    caktoSubscriptionId?: string | null;
    periodEndIso?: string | null;
    payloadJson: string;
  },
): Promise<{ matched: boolean; result: string }> {
  const db = ctx.db<typeof schema>();
  const email = input.email.trim().toLowerCase();
  const users = email
    ? await db
        .select()
        .from(schema.users)
        .where(sql`lower(${schema.users.email}) = ${email}`)
    : [];
  const user = users[0];
  const type = input.eventType.trim().toLowerCase();
  let result: string;

  if (!user) {
    result = "nenhuma conta encontrada com esse e-mail";
  } else if (ACTIVATE_EVENTS.has(type)) {
    const fallbackEnd = new Date(Date.now() + 30 * DAY_MS);
    const parsed = input.periodEndIso
      ? new Date(input.periodEndIso)
      : null;
    const periodEnd =
      parsed && !Number.isNaN(parsed.getTime()) ? parsed : fallbackEnd;
    await db
      .update(schema.users)
      .set({
        subscriptionStatus: "active",
        currentPeriodEnd: periodEnd,
        caktoCustomerId: input.caktoCustomerId ?? user.caktoCustomerId,
        caktoSubscriptionId:
          input.caktoSubscriptionId ?? user.caktoSubscriptionId,
      })
      .where(eq(schema.users.id, user.id));
    result = `assinatura ativada até ${periodEnd.toISOString().slice(0, 10)}`;
  } else if (CANCEL_EVENTS.has(type)) {
    await db
      .update(schema.users)
      .set({ subscriptionStatus: "canceled" })
      .where(eq(schema.users.id, user.id));
    result = "assinatura marcada como cancelada (vale até o fim do período)";
  } else if (BLOCK_EVENTS.has(type)) {
    await db
      .update(schema.users)
      .set({ subscriptionStatus: "blocked" })
      .where(eq(schema.users.id, user.id));
    result = "acesso bloqueado";
  } else {
    result = "evento registrado, sem mudança de status";
  }

  await db.insert(schema.webhookEvents).values({
    eventType: input.eventType,
    email,
    source: input.source,
    matchedUserId: user?.id ?? null,
    result,
    payloadJson: input.payloadJson.slice(0, 4000),
  });
  ctx.invalidateQueries();
  return { matched: user != null, result };
}

export const Actions = {
  // ---------- contas ----------

  register: defineAction({
    description:
      "Cria a conta de um novo cliente (nome, e-mail e senha) e já entra logado. A conta nasce sem acesso: o uso do app é liberado quando a assinatura é paga na Cakto (não há período gratuito).",
    request: z.object({
      name: z.string().trim().min(2, "Informe seu nome").max(60),
      email: z
        .string()
        .trim()
        .max(120)
        .regex(emailRe, "Informe um e-mail válido"),
      password: z
        .string()
        .min(6, "A senha precisa de pelo menos 6 caracteres")
        .max(100),
    }),
    response: sessionOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const email = args.email.toLowerCase();
      const existing = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, email));
      if (existing.length > 0)
        throw new Error("Já existe uma conta com esse e-mail. Faça login.");
      const salt = randomHex(16);
      const [user] = await db
        .insert(schema.users)
        .values({
          name: args.name,
          email,
          passwordHash: await hashPassword(args.password, salt),
          passwordSalt: salt,
          // Administrador somente pelo e-mail do dono da loja — nunca
          // pela ordem de cadastro.
          isAdmin: email === ADMIN_EMAIL ? 1 : 0,
          // Sem período gratuito: a conta nova fica bloqueada até a
          // assinatura ser paga (o webhook da Cakto ativa por 30 dias).
          // A conta do administrador tem acesso pelo isAdmin.
          subscriptionStatus: "blocked",
          trialEndsAt: new Date(),
        })
        .returning();
      if (!user) throw new Error("Falha ao criar a conta.");
      await db
        .insert(schema.profile)
        .values({ userId: user.id, name: user.name });
      const token = await createSession(ctx, user.id);
      ctx.invalidateQueries();
      return await toSessionOut(ctx, user, token);
    },
  }),

  login: defineAction({
    description: "Entra na conta do cliente com e-mail e senha.",
    request: z.object({
      email: z
        .string()
        .trim()
        .max(120)
        .regex(emailRe, "Informe um e-mail válido"),
      password: z.string().min(1, "Informe sua senha").max(100),
    }),
    response: sessionOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, args.email.toLowerCase()));
      const user = rows[0];
      if (!user || !(await passwordMatches(args.password, user)))
        throw new Error("E-mail ou senha incorretos.");
      const token = await createSession(ctx, user.id);
      return await toSessionOut(ctx, user, token);
    },
  }),

  logout: defineAction({
    description: "Encerra a sessão atual do cliente.",
    request: z.object({ token: tokenArg }),
    response: okOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.sessions)
        .where(eq(schema.sessions.token, args.token));
      return { ok: true as const };
    },
  }),

  getSession: defineAction({
    description:
      "Retorna os dados da sessão atual (cliente, status da assinatura e link de checkout) a partir do token salvo no aparelho.",
    request: z.object({ token: tokenArg }),
    response: sessionOut,
    async handler(ctx, args) {
      const user = await userForToken(ctx, args.token);
      return await toSessionOut(ctx, user, args.token);
    },
  }),

  getSubscription: defineAction({
    description:
      "Retorna o status atual da assinatura do cliente logado (ativa, cancelada ou bloqueada) e o link de checkout da Cakto.",
    request: z.object({ token: tokenArg }),
    response: subscriptionOut,
    async handler(ctx, args) {
      const user = await userForToken(ctx, args.token);
      return await toSubscriptionOut(ctx, user);
    },
  }),

  // ---------- webhook da Cakto ----------

  caktoWebhook: defineAction({
    description:
      "Recebe um evento da Cakto (pagamento aprovado, renovação, cancelamento, reembolso, chargeback ou falha) e libera ou bloqueia automaticamente a conta do cliente dono do e-mail. Exige o segredo do webhook configurado no painel do administrador.",
    request: z.object({
      secret: z.string().min(1).max(200),
      event: z.string().trim().min(1).max(80),
      email: z.string().trim().max(120),
      caktoCustomerId: z.string().max(120).nullable().default(null),
      caktoSubscriptionId: z.string().max(120).nullable().default(null),
      periodEnd: z.string().max(40).nullable().default(null),
    }),
    response: z.object({
      ok: z.literal(true),
      matched: z.boolean(),
      result: z.string(),
    }),
    async handler(ctx, args) {
      const s = await ensureSettings(ctx);
      if (!s.webhookSecret || args.secret !== s.webhookSecret)
        throw new Error("Segredo do webhook inválido.");
      const r = await applyWebhookEvent(ctx, {
        eventType: args.event,
        email: args.email,
        source: "cakto",
        caktoCustomerId: args.caktoCustomerId,
        caktoSubscriptionId: args.caktoSubscriptionId,
        periodEndIso: args.periodEnd,
        payloadJson: JSON.stringify(args),
      });
      return { ok: true as const, matched: r.matched, result: r.result };
    },
  }),

  // ---------- administrador da loja ----------

  adminGetPanel: defineAction({
    description:
      "Painel do administrador: configurações da Cakto (link de checkout e segredo do webhook), hospedagem (endereço público do app, URL do webhook e andamento do roteiro de lançamento), lista de clientes com o status da assinatura e os últimos eventos do webhook.",
    request: z.object({ token: tokenArg }),
    response: z.object({
      checkoutUrl: z.string(),
      webhookSecret: z.string(),
      publicUrl: z.string(),
      webhookUrl: z.string(),
      launchSteps: launchStepsOut,
      users: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          email: z.string(),
          isAdmin: z.boolean(),
          status: z.enum(["trial", "active", "canceled", "blocked"]),
          hasAccess: z.boolean(),
          trialEndsAt: z.string(),
          currentPeriodEnd: z.string().nullable(),
          createdAt: z.string(),
        }),
      ),
      events: z.array(
        z.object({
          id: z.number(),
          eventType: z.string(),
          email: z.string(),
          source: z.string(),
          result: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const s = await ensureSettings(ctx);
      const userRows = await db
        .select()
        .from(schema.users)
        .orderBy(desc(schema.users.id));
      const eventRows = await db
        .select()
        .from(schema.webhookEvents)
        .orderBy(desc(schema.webhookEvents.id))
        .limit(30);
      return {
        checkoutUrl: s.caktoCheckoutUrl,
        webhookSecret: s.webhookSecret,
        publicUrl: s.publicUrl,
        webhookUrl: webhookPublicUrl(s.publicUrl),
        launchSteps: toLaunchStepsOut(s.launchStepsJson),
        users: userRows.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          isAdmin: isAdminUser(u),
          status: u.subscriptionStatus,
          hasAccess: computeAccess(u),
          trialEndsAt: u.trialEndsAt.toISOString(),
          currentPeriodEnd: u.currentPeriodEnd
            ? u.currentPeriodEnd.toISOString()
            : null,
          createdAt: u.createdAt.toISOString(),
        })),
        events: eventRows.map((e) => ({
          id: e.id,
          eventType: e.eventType,
          email: e.email,
          source: e.source,
          result: e.result,
          createdAt: e.createdAt.toISOString(),
        })),
      };
    },
  }),

  adminUpdateSettings: defineAction({
    description:
      "Administrador: salva o link de checkout do produto na Cakto, o endereço público do app hospedado (quando enviado) e, se pedido, gera um novo segredo para o webhook.",
    request: z.object({
      token: tokenArg,
      checkoutUrl: z.string().trim().max(500),
      publicUrl: z.string().trim().max(300).optional(),
      regenerateSecret: z.boolean().default(false),
    }),
    response: z.object({
      checkoutUrl: z.string(),
      webhookSecret: z.string(),
      publicUrl: z.string(),
      webhookUrl: z.string(),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const s = await ensureSettings(ctx);
      const secret = args.regenerateSecret
        ? randomHex(18)
        : s.webhookSecret;
      const publicUrl =
        args.publicUrl !== undefined
          ? normalizePublicUrl(args.publicUrl)
          : s.publicUrl;
      await db
        .update(schema.settings)
        .set({
          caktoCheckoutUrl: args.checkoutUrl,
          webhookSecret: secret,
          publicUrl,
          updatedAt: new Date(),
        })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return {
        checkoutUrl: args.checkoutUrl,
        webhookSecret: secret,
        publicUrl,
        webhookUrl: webhookPublicUrl(publicUrl),
      };
    },
  }),

  adminSetLaunchStep: defineAction({
    description:
      "Administrador: marca ou desmarca um passo do roteiro de lançamento (publicar o app na hospedagem, conectar o domínio, cadastrar o webhook na Cakto, compra teste e teste de cancelamento) e devolve o andamento atualizado.",
    request: z.object({
      token: tokenArg,
      step: launchStepEnum,
      done: z.boolean(),
    }),
    response: z.object({ launchSteps: launchStepsOut }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const s = await ensureSettings(ctx);
      const steps = parseLaunchSteps(s.launchStepsJson);
      steps[args.step] = args.done;
      const json = JSON.stringify(steps);
      await db
        .update(schema.settings)
        .set({ launchStepsJson: json, updatedAt: new Date() })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return { launchSteps: toLaunchStepsOut(json) };
    },
  }),

  applyOwnerCheckoutUrl: defineAction({
    description:
      "Disparo automático (pós-publicação): grava nas configurações o link de checkout da Cakto fornecido pelo dono do Prumo, para o botão Assinar da tela de assinatura (e o campo do painel do administrador) apontarem para ele. Não exige login porque o disparo automático não tem sessão; o link gravado é fixo, o que o dono forneceu.",
    request: z.object({}),
    response: z.object({ checkoutUrl: z.string() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await ensureSettings(ctx);
      await db
        .update(schema.settings)
        .set({ caktoCheckoutUrl: OWNER_CHECKOUT_URL, updatedAt: new Date() })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return { checkoutUrl: OWNER_CHECKOUT_URL };
    },
  }),

  adminSetUserStatus: defineAction({
    description:
      "Administrador: libera manualmente a assinatura de um cliente por 30 dias ou bloqueia o acesso dele.",
    request: z.object({
      token: tokenArg,
      userId: z.number().int().positive(),
      action: z.enum(["activate30", "block"]),
    }),
    response: okOut,
    async handler(ctx, args) {
      await requireAdmin(ctx, args.token);
      const db = ctx.db<typeof schema>();
      if (args.action === "activate30") {
        await db
          .update(schema.users)
          .set({
            subscriptionStatus: "active",
            currentPeriodEnd: new Date(Date.now() + 30 * DAY_MS),
          })
          .where(eq(schema.users.id, args.userId));
      } else {
        await db
          .update(schema.users)
          .set({ subscriptionStatus: "blocked" })
          .where(eq(schema.users.id, args.userId));
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  adminSimulateWebhook: defineAction({
    description:
      "Administrador: dispara um evento de teste (como se viesse da Cakto) para conferir se a liberação/bloqueio automático da conta do cliente funciona.",
    request: z.object({
      token: tokenArg,
      email: z
        .string()
        .trim()
        .max(120)
        .regex(emailRe, "Informe um e-mail válido"),
      event: z.enum([
        "purchase_approved",
        "subscription_renewed",
        "subscription_canceled",
        "refund",
        "chargeback",
        "payment_failed",
      ]),
    }),
    response: z.object({
      matched: z.boolean(),
      result: z.string(),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.token);
      return await applyWebhookEvent(ctx, {
        eventType: args.event,
        email: args.email,
        source: "simulador",
        payloadJson: JSON.stringify({
          event: args.event,
          email: args.email,
          simulated: true,
        }),
      });
    },
  }),

  // ---------- finanças (sempre da conta logada, com assinatura ativa) ----------

  getOverview: defineAction({
    description:
      "Retorna o resumo financeiro de um mês da conta logada: entradas, gastos (lançamentos + contas fixas ativas somadas automaticamente), saldo já descontando as fixas, gastos por categoria incluindo fixas, lançamentos recentes e caixinhas.",
    request: z.object({ token: tokenArg, month: monthArg }),
    response: z.object({
      month: z.string(),
      incomeCents: z.number(),
      expenseCents: z.number(),
      transactionExpenseCents: z.number(),
      balanceCents: z.number(),
      fixedTotalCents: z.number(),
      fixedPaidCents: z.number(),
      fixedCount: z.number(),
      fixedPaidCount: z.number(),
      expensesByCategory: z.array(
        z.object({
          categoryId: z.number().nullable(),
          name: z.string(),
          color: z.string(),
          totalCents: z.number(),
        }),
      ),
      recent: z.array(transactionOut),
      jars: z.array(jarOut),
    }),
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const like = `${args.month}-%`;

      const txRows = await db
        .select({
          id: schema.transactions.id,
          kind: schema.transactions.kind,
          description: schema.transactions.description,
          amountCents: schema.transactions.amountCents,
          categoryId: schema.transactions.categoryId,
          categoryName: schema.categories.name,
          categoryColor: schema.categories.color,
          date: schema.transactions.date,
        })
        .from(schema.transactions)
        .leftJoin(
          schema.categories,
          eq(schema.transactions.categoryId, schema.categories.id),
        )
        .where(
          and(
            eq(schema.transactions.userId, user.id),
            sql`${schema.transactions.date} LIKE ${like}`,
          ),
        )
        .orderBy(desc(schema.transactions.date), desc(schema.transactions.id));

      let incomeCents = 0;
      let transactionExpenseCents = 0;
      const byCat = new Map<
        string,
        {
          categoryId: number | null;
          name: string;
          color: string;
          totalCents: number;
        }
      >();
      const addToCategory = (
        categoryId: number | null,
        categoryName: string | null,
        categoryColor: string | null,
        amount: number,
      ) => {
        const key = categoryId != null ? `c${categoryId}` : "none";
        const cur = byCat.get(key) ?? {
          categoryId,
          name: categoryName ?? "Sem categoria",
          color: categoryColor ?? "#aeaeb2",
          totalCents: 0,
        };
        cur.totalCents += amount;
        byCat.set(key, cur);
      };
      for (const t of txRows) {
        if (t.kind === "entrada") {
          incomeCents += t.amountCents;
        } else {
          transactionExpenseCents += t.amountCents;
          addToCategory(t.categoryId, t.categoryName, t.categoryColor, t.amountCents);
        }
      }

      const bills = await db
        .select({
          id: schema.fixedBills.id,
          amountCents: schema.fixedBills.amountCents,
          categoryId: schema.fixedBills.categoryId,
          categoryName: schema.categories.name,
          categoryColor: schema.categories.color,
        })
        .from(schema.fixedBills)
        .leftJoin(
          schema.categories,
          eq(schema.fixedBills.categoryId, schema.categories.id),
        )
        .where(
          and(
            eq(schema.fixedBills.userId, user.id),
            eq(schema.fixedBills.active, 1),
          ),
        );
      const payments =
        bills.length > 0
          ? await db
              .select()
              .from(schema.billPayments)
              .where(
                and(
                  eq(schema.billPayments.month, args.month),
                  sql`${schema.billPayments.billId} IN (${sql.join(
                    bills.map((b) => sql`${b.id}`),
                    sql`, `,
                  )})`,
                ),
              )
          : [];
      const paidIds = new Set(payments.map((p) => p.billId));
      let fixedTotalCents = 0;
      let fixedPaidCents = 0;
      for (const b of bills) {
        fixedTotalCents += b.amountCents;
        if (paidIds.has(b.id)) fixedPaidCents += b.amountCents;
        // Contas fixas entram automaticamente nos gastos do mês e por categoria
        addToCategory(b.categoryId, b.categoryName, b.categoryColor, b.amountCents);
      }
      const expenseCents = transactionExpenseCents + fixedTotalCents;

      const jarRows = await db
        .select()
        .from(schema.jars)
        .where(eq(schema.jars.userId, user.id))
        .orderBy(asc(schema.jars.id));

      return {
        month: args.month,
        incomeCents,
        expenseCents,
        transactionExpenseCents,
        balanceCents: incomeCents - expenseCents,
        fixedTotalCents,
        fixedPaidCents,
        fixedCount: bills.length,
        fixedPaidCount: paidIds.size,
        expensesByCategory: [...byCat.values()].sort(
          (a, b) => b.totalCents - a.totalCents,
        ),
        recent: txRows.slice(0, 8),
        jars: jarRows.map((j) => ({
          id: j.id,
          name: j.name,
          goalLabel: j.goalLabel,
          goalCents: j.goalCents,
          savedCents: j.savedCents,
          color: j.color,
        })),
      };
    },
  }),

  listTransactions: defineAction({
    description: "Lista os lançamentos (entradas e gastos) de um mês da conta logada.",
    request: z.object({ token: tokenArg, month: monthArg }),
    response: z.object({ transactions: z.array(transactionOut) }),
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({
          id: schema.transactions.id,
          kind: schema.transactions.kind,
          description: schema.transactions.description,
          amountCents: schema.transactions.amountCents,
          categoryId: schema.transactions.categoryId,
          categoryName: schema.categories.name,
          categoryColor: schema.categories.color,
          date: schema.transactions.date,
        })
        .from(schema.transactions)
        .leftJoin(
          schema.categories,
          eq(schema.transactions.categoryId, schema.categories.id),
        )
        .where(
          and(
            eq(schema.transactions.userId, user.id),
            sql`${schema.transactions.date} LIKE ${`${args.month}-%`}`,
          ),
        )
        .orderBy(desc(schema.transactions.date), desc(schema.transactions.id));
      return { transactions: rows };
    },
  }),

  addTransaction: defineAction({
    description: "Adiciona um lançamento de entrada ou gasto na conta logada.",
    request: z.object({
      token: tokenArg,
      kind: kindEnum,
      description: z.string().trim().min(1, "Descreva o lançamento").max(120),
      amountCents: moneyArg,
      categoryId: z.number().int().positive().nullable(),
      date: dateArg,
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .insert(schema.transactions)
        .values({
          userId: user.id,
          kind: args.kind,
          description: args.description,
          amountCents: args.amountCents,
          categoryId: args.categoryId,
          date: args.date,
        })
        .returning({ id: schema.transactions.id });
      if (!row) throw new Error("Falha ao salvar o lançamento.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateTransaction: defineAction({
    description: "Edita um lançamento existente da conta logada.",
    request: z.object({
      token: tokenArg,
      id: z.number().int().positive(),
      kind: kindEnum,
      description: z.string().trim().min(1, "Descreva o lançamento").max(120),
      amountCents: moneyArg,
      categoryId: z.number().int().positive().nullable(),
      date: dateArg,
    }),
    response: okOut,
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.transactions)
        .set({
          kind: args.kind,
          description: args.description,
          amountCents: args.amountCents,
          categoryId: args.categoryId,
          date: args.date,
        })
        .where(
          and(
            eq(schema.transactions.id, args.id),
            eq(schema.transactions.userId, user.id),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  deleteTransaction: defineAction({
    description: "Apaga um lançamento da conta logada.",
    request: z.object({
      token: tokenArg,
      id: z.number().int().positive(),
    }),
    response: okOut,
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.transactions)
        .where(
          and(
            eq(schema.transactions.id, args.id),
            eq(schema.transactions.userId, user.id),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listCategories: defineAction({
    description: "Lista todas as categorias de entradas e de gastos da conta logada.",
    request: z.object({ token: tokenArg }),
    response: z.object({ categories: z.array(categoryOut) }),
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.categories)
        .where(eq(schema.categories.userId, user.id))
        .orderBy(asc(schema.categories.kind), asc(schema.categories.name));
      return {
        categories: rows.map((c) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          color: c.color,
        })),
      };
    },
  }),

  addCategory: defineAction({
    description: "Cria uma categoria de entrada ou de gasto na conta logada.",
    request: z.object({
      token: tokenArg,
      name: z.string().trim().min(1, "Dê um nome à categoria").max(40),
      kind: kindEnum,
      color: z.string().regex(colorRe, "Cor inválida"),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .insert(schema.categories)
        .values({
          userId: user.id,
          name: args.name,
          kind: args.kind,
          color: args.color,
        })
        .returning({ id: schema.categories.id });
      if (!row) throw new Error("Falha ao criar a categoria.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateCategory: defineAction({
    description: "Edita nome e cor de uma categoria da conta logada.",
    request: z.object({
      token: tokenArg,
      id: z.number().int().positive(),
      name: z.string().trim().min(1, "Dê um nome à categoria").max(40),
      color: z.string().regex(colorRe, "Cor inválida"),
    }),
    response: okOut,
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.categories)
        .set({ name: args.name, color: args.color })
        .where(
          and(
            eq(schema.categories.id, args.id),
            eq(schema.categories.userId, user.id),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  deleteCategory: defineAction({
    description:
      "Apaga uma categoria da conta logada; os lançamentos dela ficam sem categoria.",
    request: z.object({
      token: tokenArg,
      id: z.number().int().positive(),
    }),
    response: okOut,
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.categories)
        .where(
          and(
            eq(schema.categories.id, args.id),
            eq(schema.categories.userId, user.id),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listFixedBills: defineAction({
    description:
      "Lista as contas fixas da conta logada com o status de pagamento, a data de pagamento e o recibo do mês informado.",
    request: z.object({ token: tokenArg, month: monthArg }),
    response: z.object({ bills: z.array(billOut), totalCents: z.number() }),
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({
          id: schema.fixedBills.id,
          name: schema.fixedBills.name,
          amountCents: schema.fixedBills.amountCents,
          dueDay: schema.fixedBills.dueDay,
          categoryId: schema.fixedBills.categoryId,
          categoryName: schema.categories.name,
          active: schema.fixedBills.active,
        })
        .from(schema.fixedBills)
        .leftJoin(
          schema.categories,
          eq(schema.fixedBills.categoryId, schema.categories.id),
        )
        .where(eq(schema.fixedBills.userId, user.id))
        .orderBy(asc(schema.fixedBills.dueDay), asc(schema.fixedBills.name));

      const billIds = rows.map((b) => b.id);
      const payments =
        billIds.length > 0
          ? await db
              .select()
              .from(schema.billPayments)
              .where(
                and(
                  eq(schema.billPayments.month, args.month),
                  sql`${schema.billPayments.billId} IN (${sql.join(
                    billIds.map((id) => sql`${id}`),
                    sql`, `,
                  )})`,
                ),
              )
          : [];
      const payByBill = new Map(payments.map((p) => [p.billId, p]));

      const receipts =
        billIds.length > 0
          ? await db
              .select()
              .from(schema.receipts)
              .where(
                and(
                  eq(schema.receipts.month, args.month),
                  sql`${schema.receipts.billId} IN (${sql.join(
                    billIds.map((id) => sql`${id}`),
                    sql`, `,
                  )})`,
                ),
              )
          : [];
      const receiptByBill = new Map(receipts.map((r) => [r.billId, r]));

      let totalCents = 0;
      const bills = rows.map((b) => {
        if (b.active === 1) totalCents += b.amountCents;
        const pay = payByBill.get(b.id);
        const rec = receiptByBill.get(b.id);
        return {
          id: b.id,
          name: b.name,
          amountCents: b.amountCents,
          dueDay: b.dueDay,
          categoryId: b.categoryId,
          categoryName: b.categoryName,
          active: b.active === 1,
          paid: pay != null || rec != null,
          paidDate: rec?.paidDate ?? null,
          receiptId: rec?.id ?? null,
          receiptFilename: rec?.filename ?? null,
          receiptMimeType: rec?.mimeType ?? null,
        };
      });
      return { bills, totalCents };
    },
  }),

  addFixedBill: defineAction({
    description: "Cadastra uma conta fixa mensal na conta logada.",
    request: z.object({
      token: tokenArg,
      name: z.string().trim().min(1, "Dê um nome à conta").max(80),
      amountCents: moneyArg,
      dueDay: z.number().int().min(1).max(31),
      categoryId: z.number().int().positive().nullable(),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .insert(schema.fixedBills)
        .values({
          userId: user.id,
          name: args.name,
          amountCents: args.amountCents,
          dueDay: args.dueDay,
          categoryId: args.categoryId,
          active: 1,
        })
        .returning({ id: schema.fixedBills.id });
      if (!row) throw new Error("Falha ao cadastrar a conta fixa.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateFixedBill: defineAction({
    description: "Edita uma conta fixa da conta logada (nome, valor, vencimento, categoria, ativa).",
    request: z.object({
      token: tokenArg,
      id: z.number().int().positive(),
      name: z.string().trim().min(1, "Dê um nome à conta").max(80),
      amountCents: moneyArg,
      dueDay: z.number().int().min(1).max(31),
      categoryId: z.number().int().positive().nullable(),
      active: z.boolean(),
    }),
    response: okOut,
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.fixedBills)
        .set({
          name: args.name,
          amountCents: args.amountCents,
          dueDay: args.dueDay,
          categoryId: args.categoryId,
          active: args.active ? 1 : 0,
        })
        .where(
          and(
            eq(schema.fixedBills.id, args.id),
            eq(schema.fixedBills.userId, user.id),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  deleteFixedBill: defineAction({
    description: "Apaga uma conta fixa da conta logada e seus registros de pagamento e recibos.",
    request: z.object({
      token: tokenArg,
      id: z.number().int().positive(),
    }),
    response: okOut,
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const owned = await db
        .select({ id: schema.fixedBills.id })
        .from(schema.fixedBills)
        .where(
          and(
            eq(schema.fixedBills.id, args.id),
            eq(schema.fixedBills.userId, user.id),
          ),
        );
      if (owned.length === 0) return { ok: true as const };
      const recs = await db
        .select()
        .from(schema.receipts)
        .where(eq(schema.receipts.billId, args.id));
      for (const r of recs) {
        await ctx.blobs.delete(r.blobKey).catch(() => undefined);
      }
      await db
        .delete(schema.fixedBills)
        .where(eq(schema.fixedBills.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  setBillPaid: defineAction({
    description:
      "Marca ou desmarca uma conta fixa da conta logada como paga em um mês, sem recibo.",
    request: z.object({
      token: tokenArg,
      billId: z.number().int().positive(),
      month: monthArg,
      paid: z.boolean(),
    }),
    response: okOut,
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const owned = await db
        .select({ id: schema.fixedBills.id })
        .from(schema.fixedBills)
        .where(
          and(
            eq(schema.fixedBills.id, args.billId),
            eq(schema.fixedBills.userId, user.id),
          ),
        );
      if (owned.length === 0) throw new Error("Conta fixa não encontrada.");
      if (args.paid) {
        await db
          .insert(schema.billPayments)
          .values({ billId: args.billId, month: args.month })
          .onConflictDoNothing();
      } else {
        await db
          .delete(schema.billPayments)
          .where(
            and(
              eq(schema.billPayments.billId, args.billId),
              eq(schema.billPayments.month, args.month),
            ),
          );
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  uploadReceipt: defineAction({
    description:
      "Envia o recibo/comprovante de uma conta fixa da conta logada em um mês; a conta passa a constar como paga na data informada.",
    request: z.object({
      token: tokenArg,
      billId: z.number().int().positive(),
      month: monthArg,
      paidDate: dateArg,
      filename: z.string().trim().min(1).max(200),
      mimeType: z.enum([
        "application/pdf",
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/gif",
      ]),
      dataBase64: z.string().min(1).max(14_000_000),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const owned = await db
        .select({ id: schema.fixedBills.id })
        .from(schema.fixedBills)
        .where(
          and(
            eq(schema.fixedBills.id, args.billId),
            eq(schema.fixedBills.userId, user.id),
          ),
        );
      if (owned.length === 0) throw new Error("Conta fixa não encontrada.");
      const bytes = Buffer.from(args.dataBase64, "base64");
      if (bytes.length === 0) throw new Error("Arquivo vazio.");
      if (bytes.length > 10 * 1024 * 1024)
        throw new Error("Arquivo maior que 10 MB.");

      const existing = await db
        .select()
        .from(schema.receipts)
        .where(
          and(
            eq(schema.receipts.billId, args.billId),
            eq(schema.receipts.month, args.month),
          ),
        );
      const old = existing[0];
      if (old) await ctx.blobs.delete(old.blobKey).catch(() => undefined);

      const key = `receipts/user-${user.id}/bill-${args.billId}/${args.month}-${Date.now()}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });

      const values = {
        billId: args.billId,
        month: args.month,
        paidDate: args.paidDate,
        blobKey: key,
        filename: args.filename,
        mimeType: args.mimeType,
      };
      let id: number;
      if (old) {
        await db
          .update(schema.receipts)
          .set(values)
          .where(eq(schema.receipts.id, old.id));
        id = old.id;
      } else {
        const [row] = await db
          .insert(schema.receipts)
          .values(values)
          .returning({ id: schema.receipts.id });
        if (!row) throw new Error("Falha ao guardar o recibo.");
        id = row.id;
      }

      // Subir o recibo marca a conta do mês como paga.
      await db
        .insert(schema.billPayments)
        .values({ billId: args.billId, month: args.month })
        .onConflictDoNothing();

      ctx.invalidateQueries();
      return { id };
    },
  }),

  getReceiptUrl: defineAction({
    description: "Retorna a URL para abrir o recibo guardado de uma conta fixa da conta logada.",
    request: z.object({
      token: tokenArg,
      receiptId: z.number().int().positive(),
    }),
    response: z.object({
      url: z.string(),
      filename: z.string(),
      mimeType: z.string(),
      month: z.string(),
      paidDate: z.string(),
    }),
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ rec: schema.receipts })
        .from(schema.receipts)
        .innerJoin(
          schema.fixedBills,
          eq(schema.receipts.billId, schema.fixedBills.id),
        )
        .where(
          and(
            eq(schema.receipts.id, args.receiptId),
            eq(schema.fixedBills.userId, user.id),
          ),
        );
      const rec = rows[0]?.rec;
      if (!rec) throw new Error("Recibo não encontrado.");
      const url = await ctx.blobs.getUrl(rec.blobKey);
      return {
        url,
        filename: rec.filename,
        mimeType: rec.mimeType,
        month: rec.month,
        paidDate: rec.paidDate,
      };
    },
  }),

  deleteReceipt: defineAction({
    description: "Remove o recibo guardado de uma conta fixa da conta logada em um mês.",
    request: z.object({
      token: tokenArg,
      receiptId: z.number().int().positive(),
    }),
    response: okOut,
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ rec: schema.receipts })
        .from(schema.receipts)
        .innerJoin(
          schema.fixedBills,
          eq(schema.receipts.billId, schema.fixedBills.id),
        )
        .where(
          and(
            eq(schema.receipts.id, args.receiptId),
            eq(schema.fixedBills.userId, user.id),
          ),
        );
      const rec = rows[0]?.rec;
      if (rec) {
        await ctx.blobs.delete(rec.blobKey).catch(() => undefined);
        await db
          .delete(schema.receipts)
          .where(eq(schema.receipts.id, rec.id));
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listReceiptsByBill: defineAction({
    description:
      "Lista todos os recibos guardados de uma conta fixa da conta logada, organizados por mês.",
    request: z.object({
      token: tokenArg,
      billId: z.number().int().positive(),
    }),
    response: z.object({
      receipts: z.array(
        z.object({
          id: z.number(),
          month: z.string(),
          paidDate: z.string(),
          filename: z.string(),
          mimeType: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const owned = await db
        .select({ id: schema.fixedBills.id })
        .from(schema.fixedBills)
        .where(
          and(
            eq(schema.fixedBills.id, args.billId),
            eq(schema.fixedBills.userId, user.id),
          ),
        );
      if (owned.length === 0) return { receipts: [] };
      const rows = await db
        .select()
        .from(schema.receipts)
        .where(eq(schema.receipts.billId, args.billId))
        .orderBy(desc(schema.receipts.month));
      return {
        receipts: rows.map((r) => ({
          id: r.id,
          month: r.month,
          paidDate: r.paidDate,
          filename: r.filename,
          mimeType: r.mimeType,
        })),
      };
    },
  }),

  listJars: defineAction({
    description: "Lista as caixinhas da conta logada com meta, valor guardado e progresso.",
    request: z.object({ token: tokenArg }),
    response: z.object({ jars: z.array(jarOut) }),
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.jars)
        .where(eq(schema.jars.userId, user.id))
        .orderBy(asc(schema.jars.id));
      return {
        jars: rows.map((j) => ({
          id: j.id,
          name: j.name,
          goalLabel: j.goalLabel,
          goalCents: j.goalCents,
          savedCents: j.savedCents,
          color: j.color,
        })),
      };
    },
  }),

  addJar: defineAction({
    description: "Cria uma nova caixinha de meta na conta logada.",
    request: z.object({
      token: tokenArg,
      name: z.string().trim().min(1, "Dê um nome à caixinha").max(40),
      goalLabel: z.string().trim().max(120).default(""),
      goalCents: z.number().int().min(1).max(999_999_999_99).nullable(),
      color: z.string().regex(colorRe, "Cor inválida"),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .insert(schema.jars)
        .values({
          userId: user.id,
          name: args.name,
          goalLabel: args.goalLabel,
          goalCents: args.goalCents,
          color: args.color,
          savedCents: 0,
        })
        .returning({ id: schema.jars.id });
      if (!row) throw new Error("Falha ao criar a caixinha.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateJar: defineAction({
    description: "Edita nome, objetivo, meta e cor de uma caixinha da conta logada.",
    request: z.object({
      token: tokenArg,
      id: z.number().int().positive(),
      name: z.string().trim().min(1, "Dê um nome à caixinha").max(40),
      goalLabel: z.string().trim().max(120),
      goalCents: z.number().int().min(1).max(999_999_999_99).nullable(),
      color: z.string().regex(colorRe, "Cor inválida"),
    }),
    response: okOut,
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.jars)
        .set({
          name: args.name,
          goalLabel: args.goalLabel,
          goalCents: args.goalCents,
          color: args.color,
        })
        .where(
          and(eq(schema.jars.id, args.id), eq(schema.jars.userId, user.id)),
        );
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  deleteJar: defineAction({
    description: "Apaga uma caixinha da conta logada e seus movimentos.",
    request: z.object({
      token: tokenArg,
      id: z.number().int().positive(),
    }),
    response: okOut,
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.jars)
        .where(
          and(eq(schema.jars.id, args.id), eq(schema.jars.userId, user.id)),
        );
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  addJarMovement: defineAction({
    description:
      "Registra guardar (valor positivo) ou retirar (valor negativo) dinheiro de uma caixinha da conta logada.",
    request: z.object({
      token: tokenArg,
      jarId: z.number().int().positive(),
      amountCents: z
        .number()
        .int()
        .refine((v) => v !== 0, "Informe um valor diferente de zero")
        .refine(
          (v) => Math.abs(v) <= 999_999_999_99,
          "Valor alto demais",
        ),
      note: z.string().trim().max(120).default(""),
      date: dateArg,
    }),
    response: okOut,
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.jars)
        .where(
          and(eq(schema.jars.id, args.jarId), eq(schema.jars.userId, user.id)),
        );
      const jar = rows[0];
      if (!jar) throw new Error("Caixinha não encontrada.");
      const next = jar.savedCents + args.amountCents;
      if (next < 0)
        throw new Error("O valor guardado não pode ficar negativo.");
      await db.insert(schema.jarMovements).values({
        jarId: args.jarId,
        amountCents: args.amountCents,
        note: args.note,
        date: args.date,
      });
      await db
        .update(schema.jars)
        .set({ savedCents: next })
        .where(eq(schema.jars.id, args.jarId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listJarMovements: defineAction({
    description: "Lista os movimentos recentes de uma caixinha da conta logada.",
    request: z.object({
      token: tokenArg,
      jarId: z.number().int().positive(),
      limit: z.number().int().positive().max(100).default(20),
    }),
    response: z.object({
      movements: z.array(
        z.object({
          id: z.number(),
          amountCents: z.number(),
          note: z.string(),
          date: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const user = await requireAccess(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const owned = await db
        .select({ id: schema.jars.id })
        .from(schema.jars)
        .where(
          and(eq(schema.jars.id, args.jarId), eq(schema.jars.userId, user.id)),
        );
      if (owned.length === 0) return { movements: [] };
      const rows = await db
        .select()
        .from(schema.jarMovements)
        .where(eq(schema.jarMovements.jarId, args.jarId))
        .orderBy(desc(schema.jarMovements.id))
        .limit(args.limit);
      return {
        movements: rows.map((m) => ({
          id: m.id,
          amountCents: m.amountCents,
          note: m.note,
          date: m.date,
        })),
      };
    },
  }),

  // ---------- perfil da conta logada ----------

  getProfile: defineAction({
    description:
      "Retorna o perfil da conta logada: nome exibido, tema (escuro ou claro) e a foto de perfil, se houver.",
    request: z.object({ token: tokenArg }),
    response: profileOut,
    async handler(ctx, args) {
      const user = await userForToken(ctx, args.token);
      const row = await ensureProfile(ctx, user);
      return await toProfileOut(ctx, row);
    },
  }),

  updateProfile: defineAction({
    description:
      "Atualiza o nome exibido e o tema do app (escuro ou claro) da conta logada.",
    request: z.object({
      token: tokenArg,
      name: z.string().trim().min(1, "Dê um nome ao perfil").max(60),
      theme: z.enum(["escuro", "claro"]),
    }),
    response: profileOut,
    async handler(ctx, args) {
      const user = await userForToken(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const current = await ensureProfile(ctx, user);
      const [row] = await db
        .update(schema.profile)
        .set({ name: args.name, theme: args.theme, updatedAt: new Date() })
        .where(eq(schema.profile.id, current.id))
        .returning();
      if (!row) throw new Error("Falha ao salvar o perfil.");
      await db
        .update(schema.users)
        .set({ name: args.name })
        .where(eq(schema.users.id, user.id));
      ctx.invalidateQueries();
      return await toProfileOut(ctx, row);
    },
  }),

  uploadProfilePhoto: defineAction({
    description:
      "Envia ou troca a foto de perfil da conta logada (imagem de até 5 MB).",
    request: z.object({
      token: tokenArg,
      filename: z.string().trim().min(1).max(200),
      mimeType: z.enum([
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/gif",
      ]),
      dataBase64: z.string().min(1).max(7_500_000),
    }),
    response: profileOut,
    async handler(ctx, args) {
      const user = await userForToken(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const bytes = Buffer.from(args.dataBase64, "base64");
      if (bytes.length === 0) throw new Error("Arquivo vazio.");
      if (bytes.length > 5 * 1024 * 1024)
        throw new Error("Foto maior que 5 MB.");
      const current = await ensureProfile(ctx, user);
      if (current.photoBlobKey)
        await ctx.blobs.delete(current.photoBlobKey).catch(() => undefined);
      const key = `profile/user-${user.id}/photo-${Date.now()}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      const [row] = await db
        .update(schema.profile)
        .set({
          photoBlobKey: key,
          photoMimeType: args.mimeType,
          updatedAt: new Date(),
        })
        .where(eq(schema.profile.id, current.id))
        .returning();
      if (!row) throw new Error("Falha ao guardar a foto de perfil.");
      ctx.invalidateQueries();
      return await toProfileOut(ctx, row);
    },
  }),

  deleteProfilePhoto: defineAction({
    description: "Remove a foto de perfil da conta logada; o avatar volta a mostrar as iniciais do nome.",
    request: z.object({ token: tokenArg }),
    response: profileOut,
    async handler(ctx, args) {
      const user = await userForToken(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const current = await ensureProfile(ctx, user);
      if (current.photoBlobKey)
        await ctx.blobs.delete(current.photoBlobKey).catch(() => undefined);
      const [row] = await db
        .update(schema.profile)
        .set({ photoBlobKey: null, photoMimeType: null, updatedAt: new Date() })
        .where(eq(schema.profile.id, current.id))
        .returning();
      if (!row) throw new Error("Falha ao remover a foto de perfil.");
      ctx.invalidateQueries();
      return await toProfileOut(ctx, row);
    },
  }),

  // ---------- importação do espaço antigo ----------

  importLegacyData: defineAction({
    description:
      "Administrador: inicia a cópia de todos os dados do espaço antigo 'Controle Financeiro' (categorias, lançamentos, contas fixas e meses pagos, caixinhas e movimentos, recibos e perfil) para a conta do administrador aqui no Prumo. A cópia roda em segundo plano e não duplica o que já foi importado; pode ser chamada de novo para completar o que faltar.",
    request: z.object({ token: tokenArg }),
    response: legacyImportStartOut,
    async handler(ctx, args) {
      const user = await requireAdmin(ctx, args.token);
      return await startLegacyImport(ctx, user.id);
    },
  }),

  runLegacyImport: defineAction({
    description:
      "Disparo automático (pós-publicação) da cópia dos dados do espaço antigo 'Controle Financeiro' para a conta do administrador (andrelucatoneagenda@gmail.com) aqui no Prumo. Não exige login porque o disparo automático não tem sessão: ele apenas inicia a mesma importação do painel do administrador, e as ações de gravação escrevem somente na conta do administrador, ignorando duplicados.",
    request: z.object({}),
    response: legacyImportStartOut,
    async handler(ctx) {
      const user = await adminAccount(ctx);
      return await startLegacyImport(ctx, user.id);
    },
  }),

  getLegacyImportStatus: defineAction({
    description:
      "Administrador: mostra quantos itens do espaço antigo já estão nesta conta (categorias, lançamentos, contas fixas, caixinhas e recibos).",
    request: z.object({ token: tokenArg }),
    response: legacyCountsOut,
    async handler(ctx, args) {
      const user = await requireAdmin(ctx, args.token);
      return await legacyCounts(ctx, user.id);
    },
  }),

  saveLegacyImport: defineAction({
    description:
      "Grava na conta do administrador os dados copiados do espaço antigo 'Controle Financeiro' (categorias, lançamentos, contas fixas com meses pagos, caixinhas com movimentos e o nome/tema do perfil), ignorando o que já existe para não duplicar.",
    request: legacyImportIn,
    response: legacyImportResult,
    handler: async (
      ctx,
      args,
    ): Promise<z.infer<typeof legacyImportResult>> => {
      const user = await adminAccount(ctx);
      const db = ctx.db<typeof schema>();
      const result = {
        categories: 0,
        transactions: 0,
        bills: 0,
        payments: 0,
        jars: 0,
        movements: 0,
      };
      const keyOf = (s: string) => s.trim().toLowerCase();

      // Categorias: reaproveita a de mesmo nome+tipo; cria as que faltam.
      const existingCats = await db
        .select()
        .from(schema.categories)
        .where(eq(schema.categories.userId, user.id));
      const catIdByKey = new Map(
        existingCats.map((c) => [`${c.kind}:${keyOf(c.name)}`, c.id]),
      );
      const catIdByOldId = new Map<number, number>();
      for (const c of args.categories) {
        const key = `${c.kind}:${keyOf(c.name)}`;
        let id = catIdByKey.get(key);
        if (id == null) {
          const [row] = await db
            .insert(schema.categories)
            .values({
              userId: user.id,
              name: c.name,
              kind: c.kind,
              color: c.color,
            })
            .returning({ id: schema.categories.id });
          if (!row) throw new Error("Falha ao importar uma categoria.");
          id = row.id;
          catIdByKey.set(key, id);
          result.categories++;
        }
        catIdByOldId.set(c.oldId, id);
      }
      const mapCat = (oldId: number | null): number | null =>
        oldId == null ? null : (catIdByOldId.get(oldId) ?? null);

      // Lançamentos: ignora os que já existem (mesmo tipo, descrição,
      // valor, data e categoria).
      const existingTx = await db
        .select()
        .from(schema.transactions)
        .where(eq(schema.transactions.userId, user.id));
      const txSeen = new Set(
        existingTx.map(
          (t) =>
            `${t.kind}|${keyOf(t.description)}|${t.amountCents}|${t.date}|${t.categoryId ?? ""}`,
        ),
      );
      for (const t of args.transactions) {
        const categoryId = mapCat(t.categoryOldId);
        const key = `${t.kind}|${keyOf(t.description)}|${t.amountCents}|${t.date}|${categoryId ?? ""}`;
        if (txSeen.has(key)) continue;
        txSeen.add(key);
        await db.insert(schema.transactions).values({
          userId: user.id,
          kind: t.kind,
          description: t.description,
          amountCents: t.amountCents,
          categoryId,
          date: t.date,
        });
        result.transactions++;
      }

      // Contas fixas: reaproveita a de mesmo nome; grava os meses pagos.
      const existingBills = await db
        .select()
        .from(schema.fixedBills)
        .where(eq(schema.fixedBills.userId, user.id));
      const billIdByName = new Map(
        existingBills.map((b) => [keyOf(b.name), b.id]),
      );
      for (const b of args.bills) {
        let billId = billIdByName.get(keyOf(b.name));
        if (billId == null) {
          const [row] = await db
            .insert(schema.fixedBills)
            .values({
              userId: user.id,
              name: b.name,
              amountCents: b.amountCents,
              dueDay: b.dueDay,
              categoryId: mapCat(b.categoryOldId),
              active: b.active ? 1 : 0,
            })
            .returning({ id: schema.fixedBills.id });
          if (!row) throw new Error("Falha ao importar uma conta fixa.");
          billId = row.id;
          billIdByName.set(keyOf(b.name), billId);
          result.bills++;
        }
        if (b.paidMonths.length > 0) {
          const existingPays = await db
            .select()
            .from(schema.billPayments)
            .where(eq(schema.billPayments.billId, billId));
          const paidSeen = new Set(existingPays.map((p) => p.month));
          for (const month of b.paidMonths) {
            if (paidSeen.has(month)) continue;
            paidSeen.add(month);
            // O espaço antigo só informa o mês pago (a data exata só
            // existe quando há recibo); usamos o dia do vencimento do
            // mês como registro interno do pagamento.
            const [y = 2026, m = 1] = month.split("-").map(Number);
            const day = Math.min(b.dueDay, 28);
            await db.insert(schema.billPayments).values({
              billId,
              month,
              paidAt: new Date(Date.UTC(y, m - 1, day, 12, 0, 0)),
            });
            result.payments++;
          }
        }
      }

      // Caixinhas: reaproveita a de mesmo nome; movimentos sem duplicar.
      const existingJars = await db
        .select()
        .from(schema.jars)
        .where(eq(schema.jars.userId, user.id));
      const jarIdByName = new Map(
        existingJars.map((j) => [keyOf(j.name), j.id]),
      );
      for (const j of args.jars) {
        let jarId = jarIdByName.get(keyOf(j.name));
        if (jarId == null) {
          const [row] = await db
            .insert(schema.jars)
            .values({
              userId: user.id,
              name: j.name,
              goalLabel: j.goalLabel,
              goalCents: j.goalCents,
              savedCents: j.savedCents,
              color: j.color,
            })
            .returning({ id: schema.jars.id });
          if (!row) throw new Error("Falha ao importar uma caixinha.");
          jarId = row.id;
          jarIdByName.set(keyOf(j.name), jarId);
          result.jars++;
        }
        const existingMovs = await db
          .select()
          .from(schema.jarMovements)
          .where(eq(schema.jarMovements.jarId, jarId));
        const movSeen = new Set(
          existingMovs.map(
            (m) => `${m.amountCents}|${m.date}|${keyOf(m.note)}`,
          ),
        );
        for (const m of j.movements) {
          const key = `${m.amountCents}|${m.date}|${keyOf(m.note)}`;
          if (movSeen.has(key)) continue;
          movSeen.add(key);
          await db.insert(schema.jarMovements).values({
            jarId,
            amountCents: m.amountCents,
            note: m.note,
            date: m.date,
          });
          result.movements++;
        }
      }

      // Perfil: aplica o nome e o tema do espaço antigo (a foto chega
      // separada, pela ação saveLegacyProfilePhoto).
      const profile = await ensureProfile(ctx, user);
      await db
        .update(schema.profile)
        .set({
          name: args.profileName || profile.name,
          theme: args.theme,
          updatedAt: new Date(),
        })
        .where(eq(schema.profile.id, profile.id));

      ctx.invalidateQueries();
      return result;
    },
  }),

  saveLegacyReceiptFile: defineAction({
    description:
      "Guarda na conta do administrador um recibo copiado do espaço antigo 'Controle Financeiro' (arquivo de uma conta fixa em um mês) e marca aquele mês como pago na data do recibo. Ignora se o recibo daquele mês já foi importado.",
    request: z.object({
      billName: z.string().trim().min(1).max(120),
      month: monthArg,
      paidDate: dateArg,
      filename: z.string().trim().min(1).max(200),
      mimeType: z.enum([
        "application/pdf",
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/gif",
      ]),
      dataBase64: z.string().min(1).max(14_000_000),
    }),
    response: z.object({ saved: z.boolean() }),
    handler: async (
      ctx,
      args,
    ): Promise<{ saved: boolean }> => {
      const user = await adminAccount(ctx);
      const db = ctx.db<typeof schema>();
      const bills = await db
        .select()
        .from(schema.fixedBills)
        .where(eq(schema.fixedBills.userId, user.id));
      const bill = bills.find(
        (b) => b.name.trim().toLowerCase() === args.billName.trim().toLowerCase(),
      );
      if (!bill) return { saved: false };
      const existing = await db
        .select({ id: schema.receipts.id })
        .from(schema.receipts)
        .where(
          and(
            eq(schema.receipts.billId, bill.id),
            eq(schema.receipts.month, args.month),
          ),
        );
      if (existing.length > 0) return { saved: false };
      const bytes = Buffer.from(args.dataBase64, "base64");
      if (bytes.length === 0 || bytes.length > 10 * 1024 * 1024)
        return { saved: false };
      const key = `receipts/user-${user.id}/bill-${bill.id}/${args.month}-import-${Date.now()}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      await db.insert(schema.receipts).values({
        billId: bill.id,
        month: args.month,
        paidDate: args.paidDate,
        blobKey: key,
        filename: args.filename,
        mimeType: args.mimeType,
      });
      await db
        .insert(schema.billPayments)
        .values({ billId: bill.id, month: args.month })
        .onConflictDoNothing();
      ctx.invalidateQueries();
      return { saved: true };
    },
  }),

  saveLegacyProfilePhoto: defineAction({
    description:
      "Guarda na conta do administrador a foto de perfil copiada do espaço antigo 'Controle Financeiro'. Só grava se a conta ainda não tiver foto aqui.",
    request: z.object({
      filename: z.string().trim().min(1).max(200),
      mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "image/gif"]),
      dataBase64: z.string().min(1).max(7_500_000),
    }),
    response: z.object({ saved: z.boolean() }),
    handler: async (
      ctx,
      args,
    ): Promise<{ saved: boolean }> => {
      const user = await adminAccount(ctx);
      const db = ctx.db<typeof schema>();
      const profile = await ensureProfile(ctx, user);
      if (profile.photoBlobKey) return { saved: false };
      const bytes = Buffer.from(args.dataBase64, "base64");
      if (bytes.length === 0 || bytes.length > 5 * 1024 * 1024)
        return { saved: false };
      const key = `profile/user-${user.id}/photo-import-${Date.now()}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      await db
        .update(schema.profile)
        .set({
          photoBlobKey: key,
          photoMimeType: args.mimeType,
          updatedAt: new Date(),
        })
        .where(eq(schema.profile.id, profile.id));
      ctx.invalidateQueries();
      return { saved: true };
    },
  }),
} satisfies ActionsModule;
