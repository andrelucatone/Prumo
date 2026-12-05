// Schema do Controle Financeiro Web — versão comercial (assinatura via Cakto).
// Valores monetários sempre em centavos (inteiros) para evitar erro de float.
// Cada cliente tem a sua conta (users) e todos os dados financeiros são
// isolados por user_id.

import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// ---------- contas e assinatura ----------

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  passwordSalt: text("password_salt").notNull(),
  isAdmin: integer("is_admin").notNull().default(0),
  // active = assinatura paga em dia; canceled = cancelada (acesso até o
  // fim do período); blocked = sem acesso (conta nova ou pagamento
  // pendente). "trial" é legado: não há mais período gratuito e esse
  // status não libera acesso.
  subscriptionStatus: text("subscription_status", {
    enum: ["trial", "active", "canceled", "blocked"],
  })
    .notNull()
    .default("trial"),
  trialEndsAt: integer("trial_ends_at", { mode: "timestamp_ms" }).notNull(),
  currentPeriodEnd: integer("current_period_end", { mode: "timestamp_ms" }),
  caktoCustomerId: text("cakto_customer_id"),
  caktoSubscriptionId: text("cakto_subscription_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const sessions = sqliteTable("sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  token: text("token").notNull().unique(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Linha única (id = 1): configurações da loja — link de checkout da Cakto,
// o segredo compartilhado que autentica os eventos do webhook, o
// endereço público do app depois da hospedagem e o andamento do roteiro
// de lançamento (JSON: chave do passo → concluído).
export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  caktoCheckoutUrl: text("cakto_checkout_url").notNull().default(""),
  webhookSecret: text("webhook_secret").notNull().default(""),
  // Endereço público do Prumo hospedado (ex.: https://app.exemplo.com.br),
  // sem barra no final. A URL do webhook da Cakto é derivada dele:
  // <publicUrl>/webhooks/cakto.
  publicUrl: text("public_url").notNull().default(""),
  launchStepsJson: text("launch_steps_json").notNull().default("{}"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Registro de todos os eventos recebidos do webhook da Cakto (e dos testes
// feitos no simulador do painel do administrador).
export const webhookEvents = sqliteTable("webhook_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  eventType: text("event_type").notNull(),
  email: text("email").notNull().default(""),
  source: text("source").notNull().default("cakto"),
  matchedUserId: integer("matched_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  result: text("result").notNull().default(""),
  payloadJson: text("payload_json").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// ---------- dados financeiros (por usuário) ----------

export const categories = sqliteTable("categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["entrada", "gasto"] }).notNull(),
  color: text("color").notNull().default("#0B6B4F"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const transactions = sqliteTable("transactions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["entrada", "gasto"] }).notNull(),
  description: text("description").notNull(),
  amountCents: integer("amount_cents").notNull(),
  categoryId: integer("category_id").references(() => categories.id, {
    onDelete: "set null",
  }),
  // Data do lançamento no formato YYYY-MM-DD (dia civil, sem fuso).
  date: text("date").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const fixedBills = sqliteTable("fixed_bills", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  amountCents: integer("amount_cents").notNull(),
  dueDay: integer("due_day").notNull(), // 1..31
  categoryId: integer("category_id").references(() => categories.id, {
    onDelete: "set null",
  }),
  active: integer("active").notNull().default(1),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const billPayments = sqliteTable(
  "bill_payments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    billId: integer("bill_id")
      .notNull()
      .references(() => fixedBills.id, { onDelete: "cascade" }),
    // Mês de competência no formato YYYY-MM.
    month: text("month").notNull(),
    paidAt: integer("paid_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("bill_payments_bill_month").on(t.billId, t.month)],
);

export const jars = sqliteTable("jars", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  goalLabel: text("goal_label").notNull().default(""),
  goalCents: integer("goal_cents"), // null = sem meta definida
  savedCents: integer("saved_cents").notNull().default(0),
  color: text("color").notNull().default("#0B6B4F"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const receipts = sqliteTable(
  "receipts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    billId: integer("bill_id")
      .notNull()
      .references(() => fixedBills.id, { onDelete: "cascade" }),
    // Mês de competência no formato YYYY-MM.
    month: text("month").notNull(),
    // Dia em que a conta foi paga, formato YYYY-MM-DD.
    paidDate: text("paid_date").notNull(),
    blobKey: text("blob_key").notNull(),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("receipts_bill_month").on(t.billId, t.month)],
);

// Perfil de exibição de cada usuário: nome no topo, tema do app e foto.
export const profile = sqliteTable("profile", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull().default(""),
  theme: text("theme", { enum: ["escuro", "claro"] })
    .notNull()
    .default("escuro"),
  photoBlobKey: text("photo_blob_key"),
  photoMimeType: text("photo_mime_type"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const jarMovements = sqliteTable("jar_movements", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jarId: integer("jar_id")
    .notNull()
    .references(() => jars.id, { onDelete: "cascade" }),
  // Positivo = guardar; negativo = retirar.
  amountCents: integer("amount_cents").notNull(),
  note: text("note").notNull().default(""),
  date: text("date").notNull(), // YYYY-MM-DD
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
