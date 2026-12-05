import {
useEffect,
useMemo,
useRef,
useState,
type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
SafeAreaTopScrim,
fileToBase64,
setFailureNoticeText,
} from "@hatch/space-sdk/client";
import { PdfViewer } from "@hatch/space-sdk/pdf";
import { Cell, Pie, PieChart, ResponsiveContainer } from "recharts";
import {
ArrowDownLeft,
ArrowLeftRight,
ArrowUpRight, ChevronLeft,
ChevronRight,
Check,
CreditCard,
Download,
ExternalLink,
Eye,
EyeOff,
Globe,
Home,
KeyRound,
LayoutGrid,
LogOut,
Moon,
PiggyBank,
Plus,
Receipt,
RefreshCw,
Search,
Share,
ShieldCheck,
Smartphone,
Sun,
Trash2,
Users,
X,
type LucideIcon
} from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, getStoredToken, storeToken, type ApiResponse } from "./api";
import logoUrl from "./assets/logo.png";
import {
  getDeferredPrompt,
  isIos,
  isStandalone,
  promptInstall,
  subscribeInstall,
} from "./pwa";

setFailureNoticeText((_error, message) => `Algo deu errado: ${message}`);

const FIELDS = actionFields<typeof Actions>();

type Category = ApiResponse<typeof api, "listCategories">["categories"][number];
type Tx = ApiResponse<typeof api, "listTransactions">["transactions"][number];
type Bill = ApiResponse<typeof api, "listFixedBills">["bills"][number];
type Jar = ApiResponse<typeof api, "listJars">["jars"][number];
type Profile = ApiResponse<typeof api, "getProfile">;
type AppTheme = Profile["theme"];
type Session = ApiResponse<typeof api, "getSession">;
type Subscription = Session["subscription"];
type AdminPanel = ApiResponse<typeof api, "adminGetPanel">;
type AdminUser = AdminPanel["users"][number];
type Kind = "entrada" | "gasto";
type Tab = "resumo" | "lancamentos" | "fixas" | "caixinhas" | "categorias";

// Paleta original das categorias (entradas, gastos e caixinhas) —
// as mesmas cores de antes do visual preto.
const SWATCHES = [
  "#0B6B4F",
  "#3E7C4F",
  "#2F6DB3",
  "#B3547A",
  "#7A5C2E",
  "#C4502B",
  "#D99A26",
  "#8A938E",
  "#9AB8D3",
  "#6E6E73",
];

const MONTHS_PT = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

function fmtBRL(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function parseMoney(raw: string): number | null {
  const cleaned = raw.replace(/[^\d.,]/g, "");
  if (!cleaned) return null;
  let normalized: string;
  if (cleaned.includes(",")) {
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else {
    normalized = cleaned;
  }
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100);
}

function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function todayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function shiftMonth(month: string, delta: number): string {
  const [y = 2026, m = 1] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(month: string): string {
  const [y = 2026, m = 1] = month.split("-").map(Number);
  const name = MONTHS_PT[m - 1] ?? "";
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} de ${y}`;
}

function fmtDate(iso: string): string {
  const [y = "", m = "", d = ""] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : "Tente de novo.";
}

function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
}

function subscriptionLabel(sub: Subscription): string {
  switch (sub.status) {
    case "trial":
      return "Assinatura inativa";
    case "active":
      return sub.currentPeriodEnd
        ? `Assinatura ativa até ${fmtDateTime(sub.currentPeriodEnd)}`
        : "Assinatura ativa";
    case "canceled":
      return sub.currentPeriodEnd
        ? `Cancelada — acesso até ${fmtDateTime(sub.currentPeriodEnd)}`
        : "Assinatura cancelada";
    default:
      return "Assinatura inativa";
  }
}

/* ---------- peças compartilhadas ---------- */

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="sheet-panel max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-[var(--border-light)] p-5 pb-8 sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between">
          <h2 className="num text-lg font-semibold tracking-tight text-[var(--text)]">{title}</h2>
          <button
            type="button"
            aria-label="Fechar"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--dim)]"
          >
            <X size={17} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const inputCls =
  "w-full rounded-2xl border border-transparent bg-[var(--surface-2)] px-3.5 py-2.5 text-base text-[var(--text)] outline-none placeholder:text-[var(--dim-2)] focus:border-[var(--dim-2)]";
const labelCls = "mb-1.5 block text-[13px] font-medium tracking-wide text-[var(--dim)] uppercase";
const primaryBtn =
  "w-full rounded-full bg-[var(--accent)] px-4 py-3.5 text-base font-semibold text-[var(--on-accent)] shadow-[0_14px_34px_-8px_rgba(6,152,142,0.55)] disabled:opacity-50 active:opacity-80";
const ghostBtn =
  "rounded-full bg-[var(--surface-2)] px-3.5 py-2 text-sm font-medium text-[var(--text)]";

/* Botão circular de ação rápida, no estilo da tela inicial da Revolut. */
function QuickAction({
  label,
  onClick,
  primary = false,
  children,
}: {
  label: string;
  onClick: () => void;
  primary?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex w-16 flex-col items-center gap-1.5"
    >
      <span
        aria-hidden
        className={
          primary
            ? "flex h-12 w-12 items-center justify-center rounded-full"
            : "glass-pill flex h-12 w-12 items-center justify-center rounded-full"
        }
        style={{
          backgroundColor: primary ? "var(--accent)" : undefined,
          color: primary ? "var(--on-accent)" : "var(--text)",
          boxShadow: primary
            ? "0 12px 30px -6px rgba(6, 152, 142, 0.5)"
            : undefined,
        }}
      >
        {children}
      </span>
      <span className="text-xs font-medium text-[var(--dim)]">{label}</span>
    </button>
  );
}

function ColorPicker({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (c: string) => void;
  label: string;
}) {
  return (
    <div>
      <span className={labelCls}>{label}</span>
      <div className="flex flex-wrap gap-2">
        {SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`Cor ${c}`}
            aria-pressed={value === c}
            onClick={() => onChange(c)}
            className="h-9 w-9 rounded-full"
            style={{
              backgroundColor: c,
              outline: value === c ? "3px solid var(--text)" : "none",
              outlineOffset: 2,
            }}
          />
        ))}
      </div>
    </div>
  );
}

function KindToggle({
  kind,
  onChange,
}: {
  kind: Kind;
  onChange: (k: Kind) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded-full bg-[var(--surface-2)] p-1" role="group" aria-label="Tipo">
      <button
        type="button"
        aria-pressed={kind === "entrada"}
        onClick={() => onChange("entrada")}
        className="rounded-full px-3 py-2.5 font-semibold"
        style={{
          backgroundColor:
            kind === "entrada" ? "var(--income-soft)" : "transparent",
          color: kind === "entrada" ? "var(--income)" : "var(--dim)",
        }}
      >
        Entrada
      </button>
      <button
        type="button"
        aria-pressed={kind === "gasto"}
        onClick={() => onChange("gasto")}
        className="rounded-full px-3 py-2.5 font-semibold"
        style={{
          backgroundColor:
            kind === "gasto" ? "var(--expense-soft)" : "transparent",
          color: kind === "gasto" ? "var(--expense)" : "var(--dim)",
        }}
      >
        Gasto
      </button>
    </div>
  );
}

/* ---------- formulário de lançamento ---------- */

function TransactionForm({
  categories,
  initial,
  defaultDate,
  onClose,
}: {
  categories: Category[];
  initial: Tx | null;
  defaultDate: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<Kind>(initial?.kind ?? "gasto");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [amount, setAmount] = useState(
    initial ? centsToInput(initial.amountCents) : "",
  );
  const [categoryId, setCategoryId] = useState<string>(
    initial?.categoryId != null ? String(initial.categoryId) : "",
  );
  const [date, setDate] = useState(initial?.date ?? defaultDate);
  const [error, setError] = useState("");

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["fin"] });

  const save = useMutation({
    mutationFn: async () => {
      const amountCents = parseMoney(amount);
      if (!description.trim()) throw new Error("Descreva o lançamento.");
      if (amountCents == null)
        throw new Error("Informe um valor maior que zero.");
      const payload = {
        kind,
        description: description.trim(),
        amountCents,
        categoryId: categoryId ? Number(categoryId) : null,
        date,
      };
      return initial
        ? await api.updateTransaction({ id: initial.id, ...payload })
        : await api.addTransaction(payload);
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(errMsg(e)),
  });

  const remove = useMutation({
    mutationFn: async () => {
      if (!initial) return { ok: true as const };
      return await api.deleteTransaction({ id: initial.id });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(errMsg(e)),
  });

  const options = categories.filter((c) => c.kind === kind);

  return (
    <Sheet
      title={initial ? "Editar lançamento" : "Novo lançamento"}
      onClose={onClose}
    >
      <div className="space-y-4">
        <KindToggle
          kind={kind}
          onChange={(k) => {
            setKind(k);
            setCategoryId("");
          }}
        />
        <div>
          <label className={labelCls} htmlFor="tx-desc">
            Descrição
          </label>
          <input
            id="tx-desc"
            {...FIELDS.addTransaction.description}
            className={inputCls}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={kind === "gasto" ? "Ex.: Mercado, Uber, Farmácia" : "Ex.: Salário, Freelance"}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls} htmlFor="tx-amount">
              Valor (R$)
            </label>
            <input
              id="tx-amount"
              className={inputCls}
              inputMode="decimal"
              placeholder="0,00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="tx-date">
              Data
            </label>
            <input
              id="tx-date"
              type="date"
              className={inputCls}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="tx-cat">
            Categoria
          </label>
          <select
            id="tx-cat"
            className={inputCls}
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">Sem categoria</option>
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {options.length === 0 && (
            <p className="mt-1 text-sm text-[var(--dim)]">
              Nenhuma categoria de {kind === "gasto" ? "gastos" : "entradas"}{" "}
              ainda — crie na aba Categorias.
            </p>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm font-semibold text-[var(--expense)]">
            {error}
          </p>
        )}
        <button
          type="button"
          className={primaryBtn}
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? "Salvando…" : "Salvar lançamento"}
        </button>
        {initial && (
          <button
            type="button"
            className="w-full rounded-xl px-4 py-2 font-semibold text-[var(--expense)]"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Apagar lançamento
          </button>
        )}
      </div>
    </Sheet>
  );
}

/* ---------- formulário de conta fixa ---------- */

function BillForm({
  categories,
  initial,
  onClose,
}: {
  categories: Category[];
  initial: Bill | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(initial?.name ?? "");
  const [amount, setAmount] = useState(
    initial ? centsToInput(initial.amountCents) : "",
  );
  const [dueDay, setDueDay] = useState(
    initial ? String(initial.dueDay) : "10",
  );
  const [categoryId, setCategoryId] = useState<string>(
    initial?.categoryId != null ? String(initial.categoryId) : "",
  );
  const [active, setActive] = useState(initial?.active ?? true);
  const [error, setError] = useState("");

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["fin"] });

  const save = useMutation({
    mutationFn: async () => {
      const amountCents = parseMoney(amount);
      const day = Number(dueDay);
      if (!name.trim()) throw new Error("Dê um nome à conta.");
      if (amountCents == null)
        throw new Error("Informe um valor maior que zero.");
      if (!Number.isInteger(day) || day < 1 || day > 31)
        throw new Error("Dia de vencimento deve ser entre 1 e 31.");
      const payload = {
        name: name.trim(),
        amountCents,
        dueDay: day,
        categoryId: categoryId ? Number(categoryId) : null,
      };
      return initial
        ? await api.updateFixedBill({
            id: initial.id,
            active,
            ...payload,
          })
        : await api.addFixedBill(payload);
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(errMsg(e)),
  });

  const remove = useMutation({
    mutationFn: async () => {
      if (!initial) return { ok: true as const };
      return await api.deleteFixedBill({ id: initial.id });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(errMsg(e)),
  });

  const options = categories.filter((c) => c.kind === "gasto");

  return (
    <Sheet
      title={initial ? "Editar conta fixa" : "Nova conta fixa"}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div>
          <label className={labelCls} htmlFor="bill-name">
            Nome da conta
          </label>
          <input
            id="bill-name"
            {...FIELDS.addFixedBill.name}
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: Aluguel, Internet, Energia"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls} htmlFor="bill-amount">
              Valor mensal (R$)
            </label>
            <input
              id="bill-amount"
              className={inputCls}
              inputMode="decimal"
              placeholder="0,00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="bill-due">
              Dia de vencimento
            </label>
            <input
              id="bill-due"
              {...FIELDS.addFixedBill.dueDay}
              className={inputCls}
              value={dueDay}
              onChange={(e) => setDueDay(e.target.value)}
            />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="bill-cat">
            Categoria
          </label>
          <select
            id="bill-cat"
            className={inputCls}
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">Sem categoria</option>
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        {initial && (
          <label className="flex items-center gap-3 text-base text-[var(--text)]">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
            />
            Conta ativa (entra no total mensal)
          </label>
        )}
        {error && (
          <p role="alert" className="text-sm font-semibold text-[var(--expense)]">
            {error}
          </p>
        )}
        <button
          type="button"
          className={primaryBtn}
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? "Salvando…" : "Salvar conta fixa"}
        </button>
        {initial && (
          <button
            type="button"
            className="w-full rounded-xl px-4 py-2 font-semibold text-[var(--expense)]"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Apagar conta fixa
          </button>
        )}
      </div>
    </Sheet>
  );
}

/* ---------- recibo: envio e visualização ---------- */

function ReceiptUploadForm({
  bill,
  month,
  onClose,
}: {
  bill: Bill;
  month: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [paidDate, setPaidDate] = useState(todayStr());
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const fileRef = useRef<File | null>(null);

  const upload = useMutation({
    mutationFn: async () => {
      const file = fileRef.current;
      if (!file) throw new Error("Escolha a imagem ou o PDF do recibo.");
      const allowed = [
        "application/pdf",
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/gif",
      ];
      if (!allowed.includes(file.type))
        throw new Error("Formato não aceito — use PDF, JPG, PNG, WebP ou GIF.");
      if (file.size > 10 * 1024 * 1024)
        throw new Error("Arquivo maior que 10 MB.");
      const { dataBase64 } = await fileToBase64(file);
      return await api.uploadReceipt({
        billId: bill.id,
        month,
        paidDate,
        filename: file.name,
        mimeType: file.type as
          | "application/pdf"
          | "image/jpeg"
          | "image/png"
          | "image/webp"
          | "image/gif",
        dataBase64,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["fin"] });
      onClose();
    },
    onError: (e) => setError(errMsg(e)),
  });

  return (
    <Sheet title={`Recibo — ${bill.name}`} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-[var(--dim)]">
          Mês de {monthLabel(month).toLowerCase()}. Ao salvar, a conta fica
          marcada como paga neste mês.
        </p>
        <div>
          <label className={labelCls} htmlFor="receipt-file">
            Imagem ou PDF do recibo
          </label>
          <input
            id="receipt-file"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
            className={inputCls}
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              fileRef.current = f;
              setFileName(f?.name ?? "");
            }}
          />
          {fileName && (
            <p className="mt-1 text-sm text-[var(--dim)]">{fileName}</p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="receipt-date">
            Dia em que foi paga
          </label>
          <input
            id="receipt-date"
            type="date"
            className={inputCls}
            value={paidDate}
            onChange={(e) => setPaidDate(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm font-semibold text-[var(--expense)]">
            {error}
          </p>
        )}
        <button
          type="button"
          className={primaryBtn}
          disabled={upload.isPending}
          onClick={() => upload.mutate()}
        >
          {upload.isPending ? "Enviando…" : "Guardar recibo e marcar como paga"}
        </button>
      </div>
    </Sheet>
  );
}

function ReceiptViewer({
  receiptId,
  billName,
  onClose,
}: {
  receiptId: number;
  billName: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const data = useQuery({
    queryKey: ["fin", "receipt", receiptId],
    queryFn: () => api.getReceiptUrl({ receiptId }),
  });

  const remove = useMutation({
    mutationFn: async () => await api.deleteReceipt({ receiptId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["fin"] });
      onClose();
    },
    onError: (e) => setError(errMsg(e)),
  });

  const r = data.data;
  const isImage = r?.mimeType.startsWith("image/") ?? false;

  return (
    <Sheet title={`Recibo — ${billName}`} onClose={onClose}>
      {data.isPending && <p className="text-[var(--dim)]">Carregando recibo…</p>}
      {data.error && (
        <p role="alert" className="text-[var(--expense)]">
          Não foi possível abrir o recibo.
        </p>
      )}
      {r && (
        <div className="space-y-4">
          <p className="text-sm text-[var(--dim)]">
            {monthLabel(r.month)} · paga em {fmtDate(r.paidDate)} · {r.filename}
          </p>
          {isImage ? (
            <img
              src={r.url}
              alt={`Recibo de ${billName}, ${monthLabel(r.month)}`}
              className="w-full rounded-xl border border-[var(--border)]"
            />
          ) : r.mimeType === "application/pdf" ? (
            <PdfViewer
              src={r.url}
              ariaLabel={`Recibo de ${billName}`}
              labels={{
                loading: "Carregando recibo…",
                loadError: "Não foi possível carregar o PDF.",
                pageError: "Não foi possível mostrar esta página.",
                previousPage: "Página anterior",
                nextPage: "Próxima página",
                pageIndicator: (p, t) => `Página ${p} de ${t}`,
                navigationAriaLabel: "Páginas do recibo",
                pageAriaLabel: (p, t) => `Página ${p} de ${t} do recibo`,
              }}
            />
          ) : (
            <a
              href={r.url}
              target="_blank"
              rel="noreferrer"
              className="block rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-center font-bold text-[var(--accent)]"
            >
              Abrir arquivo do recibo
            </a>
          )}
          {error && (
            <p role="alert" className="text-sm font-semibold text-[var(--expense)]">
              {error}
            </p>
          )}
          <button
            type="button"
            className="w-full rounded-xl px-4 py-2 font-semibold text-[var(--expense)]"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Remover este recibo
          </button>
        </div>
      )}
    </Sheet>
  );
}

function BillReceiptHistory({ bill }: { bill: Bill }) {
  const history = useQuery({
    queryKey: ["fin", "receipts", bill.id],
    queryFn: () => api.listReceiptsByBill({ billId: bill.id }),
  });
  const [viewing, setViewing] = useState<number | null>(null);

  if (history.isPending)
    return <p className="text-sm text-[var(--dim)]">Carregando recibos…</p>;
  const receipts = history.data?.receipts ?? [];
  if (receipts.length === 0)
    return (
      <p className="text-sm text-[var(--dim)]">
        Nenhum recibo guardado para esta conta ainda.
      </p>
    );
  return (
    <div>
      <ul className="divide-y divide-[var(--border)]">
        {receipts.map((r) => (
          <li key={r.id} className="flex items-center justify-between py-2">
            <div>
              <p className="font-semibold text-[var(--text)]">
                {monthLabel(r.month)}
              </p>
              <p className="text-sm text-[var(--dim)]">
                Paga em {fmtDate(r.paidDate)} · {r.filename}
              </p>
            </div>
            <button
              type="button"
              className={ghostBtn}
              onClick={() => setViewing(r.id)}
            >
              Abrir
            </button>
          </li>
        ))}
      </ul>
      {viewing != null && (
        <ReceiptViewer
          receiptId={viewing}
          billName={bill.name}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}

/* ---------- caixinhas ---------- */

function JarForm({
  initial,
  onClose,
}: {
  initial: Jar | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(initial?.name ?? "");
  const [goalLabel, setGoalLabel] = useState(initial?.goalLabel ?? "");
  const [goal, setGoal] = useState(
    initial?.goalCents != null ? centsToInput(initial.goalCents) : "",
  );
  const [color, setColor] = useState(initial?.color ?? SWATCHES[0]!);
  const [error, setError] = useState("");

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["fin"] });

  const save = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error("Dê um nome à caixinha.");
      const goalCents = goal.trim() ? parseMoney(goal) : null;
      if (goal.trim() && goalCents == null)
        throw new Error("Meta inválida — informe um valor maior que zero ou deixe em branco.");
      const payload = {
        name: name.trim(),
        goalLabel: goalLabel.trim(),
        goalCents,
        color,
      };
      return initial
        ? await api.updateJar({ id: initial.id, ...payload })
        : await api.addJar(payload);
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(errMsg(e)),
  });

  const remove = useMutation({
    mutationFn: async () => {
      if (!initial) return { ok: true as const };
      return await api.deleteJar({ id: initial.id });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(errMsg(e)),
  });

  return (
    <Sheet
      title={initial ? "Editar caixinha" : "Nova caixinha"}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div>
          <label className={labelCls} htmlFor="jar-name">
            Nome
          </label>
          <input
            id="jar-name"
            {...FIELDS.addJar.name}
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: André, Kátia, Casal, Viagem"
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="jar-goal-label">
            Para quê é o dinheiro?
          </label>
          <input
            id="jar-goal-label"
            {...FIELDS.addJar.goalLabel}
            className={inputCls}
            value={goalLabel}
            onChange={(e) => setGoalLabel(e.target.value)}
            placeholder="Ex.: Viagem de fim de ano, carro novo"
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="jar-goal">
            Meta (R$) — opcional
          </label>
          <input
            id="jar-goal"
            className={inputCls}
            inputMode="decimal"
            placeholder="Sem meta"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
        </div>
        <ColorPicker value={color} onChange={setColor} label="Cor" />
        {error && (
          <p role="alert" className="text-sm font-semibold text-[var(--expense)]">
            {error}
          </p>
        )}
        <button
          type="button"
          className={primaryBtn}
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? "Salvando…" : "Salvar caixinha"}
        </button>
        {initial && (
          <button
            type="button"
            className="w-full rounded-xl px-4 py-2 font-semibold text-[var(--expense)]"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Apagar caixinha
          </button>
        )}
      </div>
    </Sheet>
  );
}

function JarMovementForm({
  jar,
  mode,
  onClose,
}: {
  jar: Jar;
  mode: "guardar" | "retirar";
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(todayStr());
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const cents = parseMoney(amount);
      if (cents == null) throw new Error("Informe um valor maior que zero.");
      return await api.addJarMovement({
        jarId: jar.id,
        amountCents: mode === "guardar" ? cents : -cents,
        note: note.trim(),
        date,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["fin"] });
      onClose();
    },
    onError: (e) => setError(errMsg(e)),
  });

  return (
    <Sheet
      title={`${mode === "guardar" ? "Guardar em" : "Retirar de"} ${jar.name}`}
      onClose={onClose}
    >
      <div className="space-y-4">
        <p className="text-sm text-[var(--dim)]">
          Guardado hoje: <strong className="text-[var(--text)]">{fmtBRL(jar.savedCents)}</strong>
        </p>
        <div>
          <label className={labelCls} htmlFor="move-amount">
            Valor (R$)
          </label>
          <input
            id="move-amount"
            className={inputCls}
            inputMode="decimal"
            placeholder="0,00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="move-note">
            Observação (opcional)
          </label>
          <input
            id="move-note"
            {...FIELDS.addJarMovement.note}
            className={inputCls}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ex.: Sobrou do mês"
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="move-date">
            Data
          </label>
          <input
            id="move-date"
            type="date"
            className={inputCls}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm font-semibold text-[var(--expense)]">
            {error}
          </p>
        )}
        <button
          type="button"
          className={primaryBtn}
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending
            ? "Salvando…"
            : mode === "guardar"
              ? "Guardar valor"
              : "Retirar valor"}
        </button>
      </div>
    </Sheet>
  );
}

function JarCard({ jar }: { jar: Jar }) {
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState<"guardar" | "retirar" | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const movements = useQuery({
    queryKey: ["fin", "jar-moves", jar.id],
    queryFn: () => api.listJarMovements({ jarId: jar.id, limit: 10 }),
    enabled: showHistory,
  });

  const pct =
    jar.goalCents != null && jar.goalCents > 0
      ? Math.min(100, Math.round((jar.savedCents / jar.goalCents) * 100))
      : null;

  return (
    <section
      className="card p-5"
      aria-label={`Caixinha ${jar.name}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="num text-xl font-extrabold text-[var(--text)]">
            <span
              aria-hidden
              className="mr-2 inline-block h-3.5 w-3.5 rounded-full align-middle"
              style={{ backgroundColor: jar.color }}
            />
            {jar.name}
          </h3>
          {jar.goalLabel && (
            <p className="mt-0.5 text-sm text-[var(--dim)]">{jar.goalLabel}</p>
          )}
        </div>
        <button
          type="button"
          className={ghostBtn}
          onClick={() => setEditing(true)}
        >
          Editar
        </button>
      </div>

      <p className="num mt-4 text-3xl font-extrabold text-[var(--text)]">
        {fmtBRL(jar.savedCents)}
      </p>
      {jar.goalCents != null ? (
        <div className="mt-3">
          <div
            className="h-3 w-full overflow-hidden rounded-full bg-[var(--surface-2)]"
            role="progressbar"
            aria-valuenow={pct ?? 0}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Progresso da meta de ${jar.name}`}
          >
            <div
              className="h-full rounded-full"
              style={{ width: `${pct ?? 0}%`, backgroundColor: jar.color }}
            />
          </div>
          <p className="mt-1.5 text-sm text-[var(--dim)]">
            Meta de {fmtBRL(jar.goalCents)} · {pct}% guardado
            {jar.savedCents < jar.goalCents &&
              ` · faltam ${fmtBRL(jar.goalCents - jar.savedCents)}`}
          </p>
        </div>
      ) : (
        <p className="mt-2 text-sm text-[var(--dim)]">Sem meta definida</p>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          type="button"
          className="rounded-full bg-[var(--accent)] px-3 py-2.5 font-semibold text-[var(--on-accent)]"
          onClick={() => setMoving("guardar")}
        >
          Guardar
        </button>
        <button
          type="button"
          className="rounded-full border border-[var(--border-light)] bg-[var(--surface-2)] px-3 py-2.5 font-semibold text-[var(--text)]"
          onClick={() => setMoving("retirar")}
        >
          Retirar
        </button>
      </div>
      <button
        type="button"
        className="mt-2 w-full rounded-xl px-3 py-2 text-sm font-semibold text-[var(--dim)]"
        aria-expanded={showHistory}
        onClick={() => setShowHistory((v) => !v)}
      >
        {showHistory ? "Ocultar movimentos" : "Ver movimentos"}
      </button>
      {showHistory && (
        <div className="mt-1">
          {movements.isPending && (
            <p className="text-sm text-[var(--dim)]">Carregando…</p>
          )}
          {(movements.data?.movements.length ?? 0) === 0 &&
            !movements.isPending && (
              <p className="text-sm text-[var(--dim)]">
                Nenhum movimento registrado ainda.
              </p>
            )}
          <ul className="divide-y divide-[var(--border)]">
            {(movements.data?.movements ?? []).map((m) => (
              <li
                key={m.id}
                className="flex items-center justify-between py-2 text-sm"
              >
                <span className="text-[var(--text)]">
                  {fmtDate(m.date)}
                  {m.note ? ` · ${m.note}` : ""}
                </span>
                <span
                  className="num font-bold"
                  style={{
                    color:
                      m.amountCents >= 0
                        ? "var(--income)"
                        : "var(--expense)",
                  }}
                >
                  {m.amountCents >= 0 ? "+" : "−"}{" "}
                  {fmtBRL(Math.abs(m.amountCents))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {editing && <JarForm initial={jar} onClose={() => setEditing(false)} />}
      {moving && (
        <JarMovementForm
          jar={jar}
          mode={moving}
          onClose={() => setMoving(null)}
        />
      )}
    </section>
  );
}

/* ---------- categorias ---------- */

function CategoryForm({
  initial,
  defaultKind,
  onClose,
}: {
  initial: Category | null;
  defaultKind: Kind;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<Kind>(initial?.kind ?? defaultKind);
  const [color, setColor] = useState(initial?.color ?? SWATCHES[0]!);
  const [error, setError] = useState("");

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["fin"] });

  const save = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error("Dê um nome à categoria.");
      return initial
        ? await api.updateCategory({
            id: initial.id,
            name: name.trim(),
            color,
          })
        : await api.addCategory({ name: name.trim(), kind, color });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(errMsg(e)),
  });

  const remove = useMutation({
    mutationFn: async () => {
      if (!initial) return { ok: true as const };
      return await api.deleteCategory({ id: initial.id });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(errMsg(e)),
  });

  return (
    <Sheet
      title={initial ? "Editar categoria" : "Nova categoria"}
      onClose={onClose}
    >
      <div className="space-y-4">
        {!initial && <KindToggle kind={kind} onChange={setKind} />}
        <div>
          <label className={labelCls} htmlFor="cat-name">
            Nome
          </label>
          <input
            id="cat-name"
            {...FIELDS.addCategory.name}
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={
              kind === "gasto"
                ? "Ex.: Moradia, Alimentação, Transporte"
                : "Ex.: Salário, Freelance, Rendimentos"
            }
          />
        </div>
        <ColorPicker value={color} onChange={setColor} label="Cor" />
        {error && (
          <p role="alert" className="text-sm font-semibold text-[var(--expense)]">
            {error}
          </p>
        )}
        <button
          type="button"
          className={primaryBtn}
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? "Salvando…" : "Salvar categoria"}
        </button>
        {initial && (
          <button
            type="button"
            className="w-full rounded-xl px-4 py-2 font-semibold text-[var(--expense)]"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Apagar categoria
          </button>
        )}
      </div>
    </Sheet>
  );
}

/* ---------- linhas de lançamento e conta fixa ---------- */

function TxRow({ tx, onEdit }: { tx: Tx; onEdit: () => void }) {
  const isIn = tx.kind === "entrada";
  return (
    <li>
      <button
        type="button"
        onClick={onEdit}
        className="flex w-full items-center gap-3 py-3 text-left"
        aria-label={`Editar lançamento ${tx.description}`}
      >
        <span
          aria-hidden
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
          style={{
            backgroundColor: isIn
              ? "var(--income-soft)"
              : "var(--expense-soft)",
            color: isIn ? "var(--income)" : "var(--expense)",
          }}
        >
          {isIn ? <ArrowDownLeft size={19} /> : <ArrowUpRight size={19} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold text-[var(--text)]">
            {tx.description}
          </span>
          <span className="block text-sm text-[var(--dim)]">
            {fmtDate(tx.date)}
            {tx.categoryName ? ` · ${tx.categoryName}` : ""}
          </span>
        </span>
        <span
          className="num shrink-0 font-bold"
          style={{ color: isIn ? "var(--income)" : "var(--expense)" }}
        >
          {isIn ? "+" : "−"} {fmtBRL(tx.amountCents)}
        </span>
      </button>
    </li>
  );
}

function BillRow({
  bill,
  month,
  categories,
}: {
  bill: Bill;
  month: string;
  categories: Category[];
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [viewingReceipt, setViewingReceipt] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState("");

  const togglePaid = useMutation({
    mutationFn: async () =>
      await api.setBillPaid({
        billId: bill.id,
        month,
        paid: !bill.paid,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["fin"] }),
    onError: (e) => setError(errMsg(e)),
  });

  const isPending = bill.active && !bill.paid;

  return (
    <li
      className={
        isPending
          ? "my-3 rounded-[24px] border px-4 py-4"
          : "py-4"
      }
      style={
        isPending
          ? {
              backgroundColor: "var(--pending-soft)",
              borderColor: "var(--pending-border)",
            }
          : undefined
      }
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p
              className="truncate font-bold"
              style={{
                color: isPending ? "var(--pending)" : "var(--text)",
              }}
            >
              {bill.name}
            </p>
            {isPending && (
              <span
                className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-bold tracking-wide uppercase"
                style={{
                  backgroundColor: "var(--pending)",
                  color: "#000000",
                }}
              >
                Pendente
              </span>
            )}
          </div>
          <p
            className="text-sm"
            style={{ color: isPending ? "#d6c87a" : "var(--dim)" }}
          >
            Vence dia {bill.dueDay}
            {bill.categoryName ? ` · ${bill.categoryName}` : ""}
            {!bill.active ? " · desativada" : ""}
          </p>
          {bill.paid && (
            <p className="mt-0.5 text-sm font-semibold text-[var(--income)]">
              Paga
              {bill.paidDate ? ` em ${fmtDate(bill.paidDate)}` : " neste mês"}
              {bill.receiptFilename ? ` · recibo guardado` : ""}
            </p>
          )}
          {isPending && (
            <p
              className="mt-0.5 text-xs font-semibold"
              style={{ color: "var(--pending)" }}
            >
              Pendente neste mês
            </p>
          )}
        </div>
        <p
          className="num shrink-0 text-lg font-extrabold"
          style={{
            color: isPending ? "var(--pending)" : "var(--text)",
          }}
        >
          {fmtBRL(bill.amountCents)}
        </p>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-full px-3.5 py-2 text-sm font-semibold"
          style={{
            backgroundColor: bill.paid
              ? "var(--surface-2)"
              : isPending
                ? "var(--pending)"
                : "var(--accent)",
            color: bill.paid ? "var(--text)" : "#000000",
          }}
          disabled={togglePaid.isPending}
          onClick={() => togglePaid.mutate()}
        >
          {bill.paid ? "Desmarcar paga" : "Marcar como paga"}
        </button>
        {bill.receiptId != null ? (
          <>
            <button
              type="button"
              className={ghostBtn}
              onClick={() => setViewingReceipt(true)}
            >
              Ver recibo
            </button>
            <button
              type="button"
              className={ghostBtn}
              onClick={() => setUploading(true)}
            >
              Trocar recibo
            </button>
          </>
        ) : (
          <button
            type="button"
            className={ghostBtn}
            onClick={() => setUploading(true)}
          >
            Enviar recibo
          </button>
        )}
        <button
          type="button"
          className={ghostBtn}
          aria-expanded={showHistory}
          onClick={() => setShowHistory((v) => !v)}
        >
          Recibos anteriores
        </button>
        <button
          type="button"
          className={ghostBtn}
          onClick={() => setEditing(true)}
        >
          Editar
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm font-semibold text-[var(--expense)]">
          {error}
        </p>
      )}
      {showHistory && (
        <div className="mt-3 rounded-2xl bg-[var(--surface-2)] px-4 py-2">
          <BillReceiptHistory bill={bill} />
        </div>
      )}
      {editing && (
        <BillForm
          categories={categories}
          initial={bill}
          onClose={() => setEditing(false)}
        />
      )}
      {uploading && (
        <ReceiptUploadForm
          bill={bill}
          month={month}
          onClose={() => setUploading(false)}
        />
      )}
      {viewingReceipt && bill.receiptId != null && (
        <ReceiptViewer
          receiptId={bill.receiptId}
          billName={bill.name}
          onClose={() => setViewingReceipt(false)}
        />
      )}
    </li>
  );
}

/* ---------- perfil da conta ---------- */

// Iniciais do avatar a partir do nome do perfil: primeira e última
// palavra ("André e Kátia" → "AK"); nome de uma palavra só usa as duas
// primeiras letras.
function initialsOf(name: string): string {
  const words = name
    .replace(/&/g, " ")
    .split(/\s+/)
    .filter((w) => w && !["e", "de", "da", "do", "das", "dos"].includes(w.toLowerCase()));
  const first = words[0];
  if (!first) return "CF";
  if (words.length === 1) return first.slice(0, 2).toUpperCase();
  const last = words[words.length - 1] ?? first;
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
}

function Avatar({
  profile,
  sizeClass,
  textClass,
}: {
  profile: Profile | undefined;
  sizeClass: string;
  textClass: string;
}) {
  if (profile?.photoUrl) {
    return (
      <img
        src={profile.photoUrl}
        alt=""
        className={`${sizeClass} shrink-0 rounded-full object-cover`}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={`${sizeClass} flex shrink-0 items-center justify-center rounded-full font-extrabold text-white ${textClass}`}
      style={{
        background: "linear-gradient(135deg, #0aa48f 0%, #065f52 100%)",
        boxShadow:
          "inset 0 1px 0 rgba(255,255,255,0.45), 0 10px 24px rgba(0,0,0,0.35)",
      }}
    >
      {initialsOf(profile?.name ?? "")}
    </span>
  );
}

function ProfileSheet({
  profile,
  session,
  onClose,
  onOpenSubscription,
  onOpenAdmin,
  onLogout,
}: {
  profile: Profile;
  session: Session;
  onClose: () => void;
  onOpenSubscription: () => void;
  onOpenAdmin: () => void;
  onLogout: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(profile.name);
  const [themeChoice, setThemeChoice] = useState<AppTheme>(profile.theme);
  const [photoName, setPhotoName] = useState("");
  const [error, setError] = useState("");
  const fileRef = useRef<File | null>(null);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["fin"] });

  const save = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error("Dê um nome ao perfil.");
      return await api.updateProfile({
        name: name.trim(),
        theme: themeChoice,
      });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(errMsg(e)),
  });

  const uploadPhoto = useMutation({
    mutationFn: async () => {
      const file = fileRef.current;
      if (!file) throw new Error("Escolha uma foto.");
      const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
      if (!allowed.includes(file.type))
        throw new Error("Formato não aceito — use JPG, PNG, WebP ou GIF.");
      if (file.size > 5 * 1024 * 1024)
        throw new Error("Foto maior que 5 MB.");
      const { dataBase64 } = await fileToBase64(file);
      return await api.uploadProfilePhoto({
        filename: file.name,
        mimeType: file.type as
          | "image/jpeg"
          | "image/png"
          | "image/webp"
          | "image/gif",
        dataBase64,
      });
    },
    onSuccess: () => {
      invalidate();
      setPhotoName("");
      fileRef.current = null;
    },
    onError: (e) => setError(errMsg(e)),
  });

  const removePhoto = useMutation({
    mutationFn: async () => await api.deleteProfilePhoto({}),
    onSuccess: () => invalidate(),
    onError: (e) => setError(errMsg(e)),
  });

  return (
    <Sheet title="Perfil da conta" onClose={onClose}>
      <div className="space-y-5">
        <div className="flex flex-col items-center gap-3">
          <Avatar profile={profile} sizeClass="h-24 w-24" textClass="text-3xl" />
          <div className="w-full">
            <label className={labelCls} htmlFor="profile-photo">
              Foto de perfil
            </label>
            <input
              id="profile-photo"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className={inputCls}
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                fileRef.current = f;
                setPhotoName(f?.name ?? "");
                if (f) uploadPhoto.mutate();
              }}
            />
            {uploadPhoto.isPending && (
              <p className="mt-1 text-sm text-[var(--dim)]">Enviando foto…</p>
            )}
            {!uploadPhoto.isPending && photoName && (
              <p className="mt-1 text-sm text-[var(--dim)]">{photoName}</p>
            )}
          </div>
          {profile.hasPhoto && (
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold text-[var(--expense)]"
              disabled={removePhoto.isPending}
              onClick={() => removePhoto.mutate()}
            >
              <Trash2 size={15} aria-hidden />
              {removePhoto.isPending ? "Removendo…" : "Remover foto"}
            </button>
          )}
        </div>

        <div>
          <label className={labelCls} htmlFor="profile-name">
            Nome
          </label>
          <input
            id="profile-name"
            {...FIELDS.updateProfile.name}
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Seu nome"
          />
          <p className="mt-1 text-sm text-[var(--dim)]">
            Aparece no topo da página inicial e define as iniciais do avatar.
          </p>
        </div>

        <div>
          <span className={labelCls}>Aparência do app</span>
          <div
            className="grid grid-cols-2 gap-1 rounded-full bg-[var(--surface-2)] p-1"
            role="group"
            aria-label="Tema do app"
          >
            <button
              type="button"
              aria-pressed={themeChoice === "escuro"}
              onClick={() => setThemeChoice("escuro")}
              className="flex items-center justify-center gap-2 rounded-full px-3 py-2.5 font-semibold"
              style={{
                backgroundColor:
                  themeChoice === "escuro"
                    ? "var(--accent-soft)"
                    : "transparent",
                color:
                  themeChoice === "escuro"
                    ? "var(--text)"
                    : "var(--dim)",
              }}
            >
              <Moon size={17} aria-hidden />
              Escuro
            </button>
            <button
              type="button"
              aria-pressed={themeChoice === "claro"}
              onClick={() => setThemeChoice("claro")}
              className="flex items-center justify-center gap-2 rounded-full px-3 py-2.5 font-semibold"
              style={{
                backgroundColor:
                  themeChoice === "claro"
                    ? "var(--accent-soft)"
                    : "transparent",
                color:
                  themeChoice === "claro" ? "var(--text)" : "var(--dim)",
              }}
            >
              <Sun size={17} aria-hidden />
              Claro
            </button>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-sm font-semibold text-[var(--expense)]">
            {error}
          </p>
        )}
        <button
          type="button"
          className={primaryBtn}
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? "Salvando…" : "Salvar perfil"}
        </button>

        <div className="border-t border-[var(--border)] pt-5">
          <span className={labelCls}>Aplicativo</span>
          <div className="mt-2">
            <InstallAppCard variant="profile" />
          </div>
        </div>

        <div className="border-t border-[var(--border)] pt-5">
          <span className={labelCls}>Conta</span>
          <p className="text-sm text-[var(--dim)]">{session.email}</p>
          <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-[var(--text)]">
            <ShieldCheck size={15} aria-hidden style={{ color: "var(--income)" }} />
            {subscriptionLabel(session.subscription)}
          </p>
          <div className="mt-3 space-y-2">
            <button
              type="button"
              className={ghostBtn + " flex w-full items-center justify-center gap-2 py-2.5"}
              onClick={onOpenSubscription}
            >
              <CreditCard size={16} aria-hidden />
              Minha assinatura
            </button>
            {session.isAdmin && (
              <button
                type="button"
                className={ghostBtn + " flex w-full items-center justify-center gap-2 py-2.5"}
                onClick={onOpenAdmin}
              >
                <Users size={16} aria-hidden />
                Painel do administrador
              </button>
            )}
            <button
              type="button"
              className="flex w-full items-center justify-center gap-2 rounded-full px-3.5 py-2.5 text-sm font-semibold text-[var(--expense)]"
              onClick={onLogout}
            >
              <LogOut size={16} aria-hidden />
              Sair da conta
            </button>
          </div>
        </div>
      </div>
    </Sheet>
  );
}

/* ---------- PWA: instalar na tela inicial ---------- */

function InstallAppCard({ variant }: { variant: "auth" | "profile" }) {
  const [, setTick] = useState(0);
  useEffect(() => subscribeInstall(() => setTick((t) => t + 1)), []);
  const [justInstalled, setJustInstalled] = useState(false);
  const standalone = isStandalone();
  const canPrompt = getDeferredPrompt() != null;
  const ios = isIos();

  if (standalone) {
    if (variant === "auth") return null;
    return (
      <p className="flex items-center gap-2 text-sm text-[var(--dim)]">
        <Check size={16} aria-hidden style={{ color: "var(--income)" }} />
        O Prumo já está instalado neste aparelho.
      </p>
    );
  }
  // Sem prompt automático e sem instruções de iPhone para mostrar, a dica
  // genérica só aparece dentro do perfil — a tela de login fica limpa.
  if (!canPrompt && !ios && variant === "auth") return null;

  return (
    <div
      className={
        variant === "auth"
          ? "card mt-4 p-5"
          : "rounded-3xl bg-[var(--surface-2)] p-4"
      }
    >
      <p className="flex items-center gap-2 font-semibold text-[var(--text)]">
        <Smartphone size={17} aria-hidden style={{ color: "var(--income)" }} />
        Prumo na tela inicial
      </p>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        Instale o app no seu celular: ele ganha um ícone próprio e abre em
        tela cheia, como um aplicativo — sem precisar de loja.
      </p>
      {justInstalled ? (
        <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-[var(--text)]">
          <Check size={16} aria-hidden style={{ color: "var(--income)" }} />
          Instalado! Procure o ícone do Prumo na tela inicial.
        </p>
      ) : canPrompt ? (
        <button
          type="button"
          className={primaryBtn + " mt-3 flex items-center justify-center gap-2"}
          onClick={() => {
            void promptInstall().then((ok) => {
              if (ok) setJustInstalled(true);
            });
          }}
        >
          <Download size={17} aria-hidden />
          Instalar o app
        </button>
      ) : ios ? (
        <p className="mt-3 flex items-start gap-2 text-sm leading-relaxed text-[var(--text)]">
          <Share size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>
            No Safari, toque em <strong>Compartilhar</strong> e depois em{" "}
            <strong>“Adicionar à Tela de Início”</strong>.
          </span>
        </p>
      ) : (
        <p className="mt-3 text-sm leading-relaxed text-[var(--text)]">
          Abra o menu do navegador e toque em{" "}
          <strong>“Instalar app”</strong> ou{" "}
          <strong>“Adicionar à tela inicial”</strong>.
        </p>
      )}
    </div>
  );
}

/* ---------- conta: entrar / criar conta ---------- */

function AuthScreen({
  onAuthed,
}: {
  onAuthed: (s: Session) => void;
}) {
  const [mode, setMode] = useState<"entrar" | "criar">("entrar");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState("");

  const submit = useMutation({
    mutationFn: async () => {
      if (!email.trim() || !password) throw new Error("Preencha e-mail e senha.");
      if (mode === "criar") {
        if (!name.trim()) throw new Error("Informe seu nome.");
        return await api.register({ name: name.trim(), email: email.trim(), password });
      }
      return await api.login({ email: email.trim(), password });
    },
    onSuccess: (s) => {
      storeToken(s.token, remember);
      onAuthed(s);
    },
    onError: (e) => setError(errMsg(e)),
  });

  return (
    <div className="mx-auto w-full max-w-md px-4 pt-10 pb-16">
      <div className="flex flex-col items-center text-center">
        <img
          src={logoUrl}
          alt="Logo do Prumo"
          className="h-20 w-20 rounded-full object-cover"
          style={{ boxShadow: "0 18px 44px rgba(0,0,0,0.55), 0 0 60px rgba(6,152,142,0.3)" }}
        />
        <h1 className="num mt-6 text-6xl font-extrabold tracking-tight text-[var(--text)]">
          Prumo
        </h1>
        <p className="mt-2 text-base font-semibold text-[var(--text)]">
          Você no controle do seu dinheiro.
        </p>
        <p className="mt-1.5 text-sm text-[var(--dim)]">
          Resumo do mês, lançamentos, contas fixas e caixinhas — tudo em um só lugar.
        </p>
        <p className="num mt-3 rounded-full px-3.5 py-1.5 text-sm font-bold text-[var(--text)]" style={{ backgroundColor: "var(--income-soft)", color: "var(--income)" }}>
          {fmtBRL(1990)}/mês
        </p>
      </div>

      <div className="card mt-7 p-5">
        <div
          className="grid grid-cols-2 gap-1 rounded-full bg-[var(--surface-2)] p-1"
          role="group"
          aria-label="Entrar ou criar conta"
        >
          {(["entrar", "criar"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => {
                setMode(m);
                setError("");
              }}
              className="rounded-full px-3 py-2.5 font-semibold"
              style={{
                backgroundColor: mode === m ? "var(--accent-soft)" : "transparent",
                color: mode === m ? "var(--text)" : "var(--dim)",
              }}
            >
              {m === "entrar" ? "Entrar" : "Criar conta"}
            </button>
          ))}
        </div>

        <form
          className="mt-5 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit.mutate();
          }}
        >
          {mode === "criar" && (
            <div>
              <label className={labelCls} htmlFor="auth-name">
                Nome
              </label>
              <input
                id="auth-name"
                {...FIELDS.register.name}
                className={inputCls}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Seu nome"
                autoComplete="name"
              />
            </div>
          )}
          <div>
            <label className={labelCls} htmlFor="auth-email">
              E-mail
            </label>
            <input
              id="auth-email"
              {...FIELDS.login.email}
              className={inputCls}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="voce@email.com"
              autoComplete="email"
              inputMode="email"
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="auth-password">
              Senha
            </label>
            {mode === "criar" ? (
              <input
                id="auth-password"
                {...FIELDS.register.password}
                type="password"
                className={inputCls}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Pelo menos 6 caracteres"
                autoComplete="new-password"
              />
            ) : (
              <input
                id="auth-password"
                {...FIELDS.login.password}
                type="password"
                className={inputCls}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Sua senha"
                autoComplete="current-password"
              />
            )}
          </div>
          <label
            htmlFor="auth-remember"
            className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-[var(--text)]"
          >
            <input
              id="auth-remember"
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="h-5 w-5 shrink-0 accent-[#0aa48f]"
            />
            Lembrar login
            <span className="text-xs font-normal text-[var(--dim)]">
              (continuar conectado neste aparelho)
            </span>
          </label>
          {error && (
            <p role="alert" className="text-sm font-semibold text-[var(--expense)]">
              {error}
            </p>
          )}
          <button type="submit" className={primaryBtn} disabled={submit.isPending}>
            {submit.isPending
              ? "Aguarde…"
              : mode === "criar"
                ? "Criar conta"
                : "Entrar"}
          </button>
          <p className="text-center text-xs leading-relaxed text-[var(--dim)]">
            {mode === "criar"
              ? "Ao criar a conta, você vai direto para a assinatura de R$ 19,90/mês, paga na Cakto. Assim que o pagamento é confirmado, o app é liberado automaticamente."
              : "Use o mesmo e-mail da sua compra na Cakto para a assinatura ser reconhecida."}
          </p>
        </form>
      </div>
      <InstallAppCard variant="auth" />
    </div>
  );
}

/* ---------- assinatura ---------- */

function CheckoutButton({ sub }: { sub: Subscription }) {
  if (!sub.checkoutUrl) {
    return (
      <p className="rounded-2xl bg-[var(--surface-2)] px-4 py-3 text-center text-sm text-[var(--dim)]">
        O link de pagamento na Cakto está sendo configurado. Volte em instantes.
      </p>
    );
  }
  return (
    <a
      href={sub.checkoutUrl}
      target="_blank"
      rel="noreferrer"
      className={primaryBtn + " flex items-center justify-center gap-2"}
      aria-label="Assinar pela Cakto"
    >
      Assinar por {fmtBRL(sub.planPriceCents)}/mês na Cakto
      <ExternalLink size={17} aria-hidden />
    </a>
  );
}

function BlockedScreen({
  session,
  onRefresh,
  onLogout,
}: {
  session: Session;
  onRefresh: () => void;
  onLogout: () => void;
}) {
  const sub = session.subscription;
  return (
    <div className="mx-auto w-full max-w-md px-4 pt-10 pb-16">
      <div className="flex flex-col items-center text-center">
        <img
          src={logoUrl}
          alt="Logo do Prumo"
          className="h-20 w-20 rounded-full object-cover"
          style={{ boxShadow: "0 18px 44px rgba(0,0,0,0.55), 0 0 60px rgba(6,152,142,0.3)" }}
        />
        <h1 className="num mt-5 text-2xl font-extrabold tracking-tight text-[var(--text)]">
          Assinatura inativa
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          Olá, {session.name}. Para continuar usando o Controle Financeiro,
          assine o plano de <strong className="text-[var(--text)]">{fmtBRL(sub.planPriceCents)}/mês</strong>.
          Assim que o pagamento for confirmado na Cakto, seu acesso é liberado
          automaticamente — sem você precisar fazer mais nada.
        </p>
      </div>
      <div className="card mt-7 space-y-3 p-5">
        <CheckoutButton sub={sub} />
        <button
          type="button"
          className={ghostBtn + " flex w-full items-center justify-center gap-2 py-3"}
          onClick={onRefresh}
        >
          <RefreshCw size={16} aria-hidden />
          Já paguei — verificar minha assinatura
        </button>
        <p className="text-center text-xs text-[var(--dim)]">
          Pagou com outro e-mail? Entre com o e-mail usado na compra: {session.email}
        </p>
        <button
          type="button"
          className="flex w-full items-center justify-center gap-2 rounded-full px-3.5 py-2 text-sm font-semibold text-[var(--expense)]"
          onClick={onLogout}
        >
          <LogOut size={15} aria-hidden />
          Sair da conta
        </button>
      </div>
      <InstallAppCard variant="auth" />
    </div>
  );
}

function SubscriptionSheet({
  session,
  onClose,
}: {
  session: Session;
  onClose: () => void;
}) {
  const sub = session.subscription;
  return (
    <Sheet title="Minha assinatura" onClose={onClose}>
      <div className="space-y-4">
        <div className="rounded-3xl bg-[var(--surface-2)] p-4">
          <p className="text-[13px] font-medium tracking-wide text-[var(--dim)] uppercase">
            Plano mensal
          </p>
          <p className="num mt-1 text-3xl font-extrabold tracking-tight text-[var(--text)]">
            {fmtBRL(sub.planPriceCents)}
            <span className="text-base font-medium text-[var(--dim)]"> / mês</span>
          </p>
          <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-[var(--text)]">
            <ShieldCheck size={15} aria-hidden style={{ color: "var(--income)" }} />
            {subscriptionLabel(sub)}
          </p>
          <p className="mt-1 text-sm text-[var(--dim)]">Conta: {session.email}</p>
        </div>
        {!sub.hasAccess && <CheckoutButton sub={sub} />}
        <p className="text-sm leading-relaxed text-[var(--dim)]">
          O pagamento é feito na Cakto. Quando ele é aprovado, a Cakto avisa o
          app pelo webhook e seu acesso é liberado na hora. Se a assinatura for
          cancelada, reembolsada ou a cobrança falhar, o acesso é bloqueado
          automaticamente.
        </p>
      </div>
    </Sheet>
  );
}

/* ---------- painel do administrador ---------- */

const WEBHOOK_EVENT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "purchase_approved", label: "Pagamento aprovado (libera)" },
  { value: "subscription_renewed", label: "Assinatura renovada (libera)" },
  { value: "subscription_canceled", label: "Assinatura cancelada" },
  { value: "refund", label: "Reembolso (bloqueia)" },
  { value: "chargeback", label: "Chargeback (bloqueia)" },
  { value: "payment_failed", label: "Pagamento falhou (bloqueia)" },
];

// Roteiro de lançamento na hospedagem própria: as chaves batem com o
// launchStepEnum do servidor; título e descrição são só apresentação.
const LAUNCH_STEP_META: Array<{
  step: "publicar" | "dominio" | "webhook" | "compra_teste" | "cancelamento_teste";
  title: string;
  desc: string;
}> = [
  {
    step: "publicar",
    title: "Publicar o app na Railway",
    desc: "Crie o projeto na Railway (plano Hobby, US$ 5/mês) e publique o Prumo a partir do código-fonte. É essa publicação que dá ao app um endereço público, completa o PWA (o arquivo sw.js passa a ser servido na raiz) e permite que a Cakto alcance o webhook.",
  },
  {
    step: "dominio",
    title: "Conectar o domínio",
    desc: "Aponte o domínio do Prumo (ou um subdomínio, como app.) para a publicação na Railway, salve o endereço no campo acima e confira se o app abre nele.",
  },
  {
    step: "webhook",
    title: "Cadastrar o webhook na Cakto",
    desc: "No produto da Cakto, crie o webhook com a URL gerada acima, envie junto o segredo do webhook (seção Cakto, logo abaixo) e marque os eventos de pagamento aprovado, renovação, cancelamento, reembolso e chargeback. O app identifica o cliente pelo e-mail da compra e libera ou bloqueia a conta sozinho.",
  },
  {
    step: "compra_teste",
    title: "Compra teste de R$ 19,90",
    desc: "Crie uma conta com outro e-mail, pague pelo checkout da Cakto e confira: o acesso libera na hora e o evento aparece em “Eventos do webhook”, mais abaixo neste painel.",
  },
  {
    step: "cancelamento_teste",
    title: "Teste de cancelamento e reembolso",
    desc: "Cancele a assinatura de teste na Cakto e confira se a conta vale só até o fim do período pago; depois peça o reembolso do teste e confira se o acesso bloqueia.",
  },
];

function AdminSheet({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const panel = useQuery({
    queryKey: ["fin", "admin"],
    queryFn: () => api.adminGetPanel({}),
  });
  const data = panel.data;
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [publicUrl, setPublicUrl] = useState<string | null>(null);
  const launchDone = new Map(
    (data?.launchSteps ?? []).map((s) => [s.step, s.done] as const),
  );
  const launchDoneCount = (data?.launchSteps ?? []).filter(
    (s) => s.done,
  ).length;
  const [simEmail, setSimEmail] = useState("");
  const [simEvent, setSimEvent] = useState("purchase_approved");
  const [simResult, setSimResult] = useState("");
  const [error, setError] = useState("");

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["fin"] });
  };

  const saveSettings = useMutation({
    mutationFn: async (regenerate: boolean) =>
      await api.adminUpdateSettings({
        checkoutUrl: (checkoutUrl ?? data?.checkoutUrl ?? "").trim(),
        publicUrl: (publicUrl ?? data?.publicUrl ?? "").trim(),
        regenerateSecret: regenerate,
      }),
    onSuccess: () => {
      setCheckoutUrl(null);
      setPublicUrl(null);
      invalidate();
    },
    onError: (e) => setError(errMsg(e)),
  });

  const setLaunchStep = useMutation({
    mutationFn: async (input: {
      step: (typeof LAUNCH_STEP_META)[number]["step"];
      done: boolean;
    }) => await api.adminSetLaunchStep(input),
    onSuccess: invalidate,
    onError: (e) => setError(errMsg(e)),
  });

  const setStatus = useMutation({
    mutationFn: async (input: { userId: number; action: "activate30" | "block" }) =>
      await api.adminSetUserStatus(input),
    onSuccess: invalidate,
    onError: (e) => setError(errMsg(e)),
  });

  const legacyStatus = useQuery({
    queryKey: ["fin", "legacy-import"],
    queryFn: () => api.getLegacyImportStatus({}),
  });
  const [importMsg, setImportMsg] = useState("");
  const importLegacy = useMutation({
    mutationFn: async () => await api.importLegacyData({}),
    onSuccess: (r) => {
      if (r.alreadyImported) {
        setImportMsg(
          "Importação iniciada de novo para completar o que faltar. Ela roda em segundo plano, leva alguns minutos e não duplica o que já está aqui.",
        );
      } else {
        setImportMsg(
          "Importação iniciada. Ela roda em segundo plano e leva alguns minutos; feche e reabra o painel para acompanhar.",
        );
      }
      legacyStatus.refetch();
    },
    onError: (e) => setError(errMsg(e)),
  });

  const simulate = useMutation({
    mutationFn: async () => {
      if (!simEmail.trim()) throw new Error("Informe o e-mail do cliente.");
      return await api.adminSimulateWebhook({
        email: simEmail.trim(),
        event: simEvent as
          | "purchase_approved"
          | "subscription_renewed"
          | "subscription_canceled"
          | "refund"
          | "chargeback"
          | "payment_failed",
      });
    },
    onSuccess: (r) => {
      setSimResult(r.matched ? `Evento aplicado: ${r.result}.` : "Nenhuma conta com esse e-mail.");
      invalidate();
    },
    onError: (e) => setError(errMsg(e)),
  });

  const statusBadge = (u: AdminUser) => {
    if (u.hasAccess)
      return { text: "Ativo", color: "var(--income)", bg: "var(--income-soft)" };
    return { text: "Sem acesso", color: "var(--expense)", bg: "var(--expense-soft)" };
  };

  return (
    <Sheet title="Painel do administrador" onClose={onClose}>
      {panel.isPending && <p className="py-6 text-center text-[var(--dim)]">Carregando…</p>}
      {panel.error && (
        <p role="alert" className="py-6 text-center font-semibold text-[var(--expense)]">
          {errMsg(panel.error)}
        </p>
      )}
      {data && (
        <div className="space-y-6">
          <section aria-label="Hospedagem e lançamento">
            <h3 className="num text-base font-semibold tracking-tight text-[var(--text)]">
              Hospedagem e lançamento
            </h3>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              Hoje o Prumo roda dentro da Muse, sem endereço público — por
              isso a Cakto ainda não consegue avisar o app quando alguém
              paga. Este roteiro leva o app para a hospedagem própria,
              liga o domínio e o webhook, e termina com os testes de
              compra e cancelamento. Marque cada passo ao concluir.
            </p>
            <p className="mt-3 text-sm font-semibold text-[var(--text)]">
              {launchDoneCount} de {LAUNCH_STEP_META.length} passos
              concluídos
            </p>
            <div
              className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--surface-2)]"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={LAUNCH_STEP_META.length}
              aria-valuenow={launchDoneCount}
              aria-label="Progresso do lançamento"
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: `${(launchDoneCount / LAUNCH_STEP_META.length) * 100}%`,
                  backgroundColor: "var(--income)",
                }}
              />
            </div>
            <div className="mt-4">
              <label className={labelCls} htmlFor="admin-public-url">
                Endereço público do app
              </label>
              <input
                id="admin-public-url"
                {...FIELDS.adminUpdateSettings.publicUrl}
                className={inputCls}
                value={publicUrl ?? data.publicUrl}
                onChange={(e) => setPublicUrl(e.target.value)}
                placeholder="https://app.seudominio.com.br"
                inputMode="url"
              />
              <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
                Preencha depois de conectar o domínio na hospedagem. É
                deste endereço que sai a URL do webhook para cadastrar na
                Cakto.
              </p>
            </div>
            <div className="mt-3">
              <span className={labelCls}>URL do webhook (para colar na Cakto)</span>
              {data.webhookUrl ? (
                <div className="flex items-center gap-2">
                  <span className="num min-w-0 flex-1 truncate rounded-2xl bg-[var(--surface-2)] px-3.5 py-2.5 text-sm text-[var(--text)]">
                    {data.webhookUrl}
                  </span>
                  <Globe size={16} aria-hidden className="shrink-0 text-[var(--dim)]" />
                </div>
              ) : (
                <p className="text-sm text-[var(--dim)]">
                  Salve o endereço público do app para gerar a URL do
                  webhook.
                </p>
              )}
            </div>
            <button
              type="button"
              className={primaryBtn + " mt-3"}
              disabled={saveSettings.isPending}
              onClick={() => saveSettings.mutate(false)}
            >
              Salvar endereço
            </button>
            <ul className="mt-5 space-y-4">
              {LAUNCH_STEP_META.map((meta, i) => {
                const done = launchDone.get(meta.step) ?? false;
                return (
                  <li key={meta.step} className="flex gap-3">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={done}
                      aria-label={`Passo ${i + 1}: ${meta.title}`}
                      disabled={setLaunchStep.isPending}
                      onClick={() =>
                        setLaunchStep.mutate({ step: meta.step, done: !done })
                      }
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
                      style={{
                        borderColor: done
                          ? "var(--income)"
                          : "var(--border-light)",
                        backgroundColor: done ? "var(--income)" : "transparent",
                        color: "#06231a",
                      }}
                    >
                      {done && <Check size={17} strokeWidth={3} aria-hidden />}
                    </button>
                    <div className="min-w-0">
                      <p
                        className="font-semibold text-[var(--text)]"
                        style={
                          done
                            ? {
                                color: "var(--dim)",
                                textDecoration: "line-through",
                              }
                            : undefined
                        }
                      >
                        {i + 1}. {meta.title}
                      </p>
                      <p className="mt-0.5 text-sm leading-relaxed text-[var(--dim)]">
                        {meta.desc}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-label="Configurações da Cakto">
            <h3 className="num text-base font-semibold tracking-tight text-[var(--text)]">
              Cakto
            </h3>
            <div className="mt-3 space-y-3">
              <div>
                <label className={labelCls} htmlFor="admin-checkout">
                  Link de checkout do produto (R$ 19,90/mês)
                </label>
                <input
                  id="admin-checkout"
                  {...FIELDS.adminUpdateSettings.checkoutUrl}
                  className={inputCls}
                  value={checkoutUrl ?? data.checkoutUrl}
                  onChange={(e) => setCheckoutUrl(e.target.value)}
                  placeholder="Cole aqui o link do produto criado na Cakto"
                  inputMode="url"
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="admin-secret">
                  Segredo do webhook
                </label>
                <div className="flex items-center gap-2">
                  <span
                    id="admin-secret"
                    className="num min-w-0 flex-1 truncate rounded-2xl bg-[var(--surface-2)] px-3.5 py-2.5 text-sm text-[var(--text)]"
                  >
                    {data.webhookSecret || "—"}
                  </span>
                  <KeyRound size={16} aria-hidden className="shrink-0 text-[var(--dim)]" />
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
                  Ao criar o webhook no produto da Cakto, cadastre os eventos de
                  pagamento aprovado, renovação, cancelamento, reembolso e
                  chargeback apontando para a URL do webhook gerada na seção
                  Hospedagem e lançamento (acima) e envie este segredo junto.
                  O app identifica o cliente pelo e-mail da compra e libera
                  ou bloqueia a conta sozinho.
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={primaryBtn + " flex-1"}
                  disabled={saveSettings.isPending}
                  onClick={() => saveSettings.mutate(false)}
                >
                  Salvar configurações
                </button>
                <button
                  type="button"
                  className={ghostBtn}
                  disabled={saveSettings.isPending}
                  onClick={() => saveSettings.mutate(true)}
                >
                  Novo segredo
                </button>
              </div>
            </div>
          </section>

          <section aria-label="Clientes">
            <h3 className="num text-base font-semibold tracking-tight text-[var(--text)]">
              Clientes ({data.users.length})
            </h3>
            <ul className="mt-2 divide-y divide-[var(--border)]">
              {data.users.map((u) => {
                const badge = statusBadge(u);
                return (
                  <li key={u.id} className="py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-[var(--text)]">
                          {u.name}
                          {u.isAdmin ? " · admin" : ""}
                        </span>
                        <span className="block truncate text-xs text-[var(--dim)]">{u.email}</span>
                      </span>
                      <span
                        className="shrink-0 rounded-full px-2.5 py-1 text-xs font-bold"
                        style={{ color: badge.color, backgroundColor: badge.bg }}
                      >
                        {badge.text}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[var(--dim)]">
                      {u.status === "trial" && "Sem assinatura ativa"}
                      {u.status === "active" && `Assinatura até ${fmtDateTime(u.currentPeriodEnd)}`}
                      {u.status === "canceled" && `Cancelada · acesso até ${fmtDateTime(u.currentPeriodEnd)}`}
                      {u.status === "blocked" && "Acesso bloqueado"}
                    </p>
                    {!u.isAdmin && (
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          className={ghostBtn}
                          disabled={setStatus.isPending}
                          onClick={() => setStatus.mutate({ userId: u.id, action: "activate30" })}
                        >
                          Liberar 30 dias
                        </button>
                        <button
                          type="button"
                          className={ghostBtn}
                          disabled={setStatus.isPending}
                          onClick={() => setStatus.mutate({ userId: u.id, action: "block" })}
                        >
                          Bloquear
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-label="Dados do app antigo">
            <h3 className="num text-base font-semibold tracking-tight text-[var(--text)]">
              Dados do app antigo
            </h3>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              Copia tudo do seu espaço antigo “Controle Financeiro” para esta
              conta: categorias, lançamentos, contas fixas com os meses pagos,
              caixinhas com os movimentos, recibos e o perfil (nome, tema e
              foto).
            </p>
            {legacyStatus.data?.hasData ? (
              <p className="mt-3 text-sm font-semibold text-[var(--text)]">
                Já estão aqui: {legacyStatus.data.categories} categorias ·{" "}
                {legacyStatus.data.transactions} lançamentos ·{" "}
                {legacyStatus.data.bills} contas fixas ·{" "}
                {legacyStatus.data.jars} caixinhas ·{" "}
                {legacyStatus.data.receipts} recibos.
              </p>
            ) : (
              <p className="mt-3 text-sm text-[var(--dim)]">
                {legacyStatus.isPending
                  ? "Verificando…"
                  : "Nenhum dado do app antigo nesta conta ainda."}
              </p>
            )}
            <button
              type="button"
              className={primaryBtn + " mt-3"}
              disabled={importLegacy.isPending}
              onClick={() => importLegacy.mutate()}
            >
              {importLegacy.isPending
                ? "Iniciando…"
                : legacyStatus.data?.hasData
                  ? "Completar importação (sem duplicar)"
                  : "Importar dados do app antigo"}
            </button>
            {importMsg && (
              <p className="mt-2 text-sm font-semibold text-[var(--text)]">
                {importMsg}
              </p>
            )}
          </section>

          <section aria-label="Testar o webhook">
            <h3 className="num text-base font-semibold tracking-tight text-[var(--text)]">
              Testar o webhook
            </h3>
            <p className="mt-1 text-sm text-[var(--dim)]">
              Dispara um evento de teste, igual ao que a Cakto envia, para
              conferir a liberação e o bloqueio automáticos.
            </p>
            <div className="mt-3 space-y-3">
              <div>
                <label className={labelCls} htmlFor="sim-email">
                  E-mail do cliente
                </label>
                <input
                  id="sim-email"
                  {...FIELDS.adminSimulateWebhook.email}
                  className={inputCls}
                  value={simEmail}
                  onChange={(e) => setSimEmail(e.target.value)}
                  placeholder="cliente@email.com"
                  inputMode="email"
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="sim-event">
                  Evento
                </label>
                <select
                  id="sim-event"
                  className={inputCls}
                  value={simEvent}
                  onChange={(e) => setSimEvent(e.target.value)}
                >
                  {WEBHOOK_EVENT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                className={primaryBtn}
                disabled={simulate.isPending}
                onClick={() => simulate.mutate()}
              >
                {simulate.isPending ? "Enviando…" : "Enviar evento de teste"}
              </button>
              {simResult && (
                <p className="text-sm font-semibold text-[var(--text)]">{simResult}</p>
              )}
            </div>
          </section>

          <section aria-label="Eventos recebidos">
            <h3 className="num text-base font-semibold tracking-tight text-[var(--text)]">
              Eventos do webhook
            </h3>
            {data.events.length === 0 ? (
              <p className="mt-2 text-sm text-[var(--dim)]">
                Nenhum evento recebido ainda.
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-[var(--border)]">
                {data.events.map((e) => (
                  <li key={e.id} className="py-2.5 text-sm">
                    <span className="font-semibold text-[var(--text)]">{e.eventType}</span>
                    <span className="text-[var(--dim)]">
                      {" "}· {e.email || "sem e-mail"} · via {e.source} ·{" "}
                      {new Date(e.createdAt).toLocaleString("pt-BR", {
                        day: "2-digit",
                        month: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    <span className="block text-xs text-[var(--dim)]">{e.result}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {error && (
            <p role="alert" className="text-sm font-semibold text-[var(--expense)]">
              {error}
            </p>
          )}
        </div>
      )}
    </Sheet>
  );
}

/* ---------- app principal ---------- */

const TABS: Array<{ id: Tab; label: string; icon: LucideIcon }> = [
  { id: "resumo", label: "Resumo", icon: Home },
  { id: "lancamentos", label: "Lançamentos", icon: ArrowLeftRight },
  { id: "fixas", label: "Contas fixas", icon: Receipt },
  { id: "caixinhas", label: "Caixinhas", icon: PiggyBank },
  { id: "categorias", label: "Categorias", icon: LayoutGrid },
];

export function App() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("resumo");
  const [month, setMonth] = useState(currentMonth());
  const [searchQuery, setSearchQuery] = useState("");
  const [txForm, setTxForm] = useState<{ tx: Tx | null } | null>(null);
  const [billFormOpen, setBillFormOpen] = useState(false);
  const [jarFormOpen, setJarFormOpen] = useState(false);
  const [catForm, setCatForm] = useState<{
    cat: Category | null;
    kind: Kind;
  } | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [subscriptionOpen, setSubscriptionOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [hasToken, setHasToken] = useState<boolean>(
    () => getStoredToken() != null,
  );

  // Sessão da conta: sem token salvo, o app mostra a tela de entrar/criar
  // conta; com a assinatura inativa, mostra a tela de assinatura.
  const sessionQ = useQuery({
    queryKey: ["fin", "session"],
    queryFn: () => api.getSession({}),
    enabled: hasToken,
    retry: false,
  });
  const session = sessionQ.data;
  const access = session?.subscription.hasAccess ?? false;

  const doLogout = () => {
    void api.logout({}).catch(() => undefined);
    storeToken(null);
    setHasToken(false);
    setProfileOpen(false);
    setSubscriptionOpen(false);
    setAdminOpen(false);
    queryClient.clear();
  };

  const handleAuthed = (s: Session) => {
    setHasToken(true);
    queryClient.setQueryData(["fin", "session"], s);
    queryClient.invalidateQueries({ queryKey: ["fin"] });
  };

  const profileQ = useQuery({
    queryKey: ["fin", "profile"],
    queryFn: () => api.getProfile({}),
    enabled: hasToken && session != null,
  });
  const profile = profileQ.data;
  const theme: AppTheme = profile?.theme ?? "escuro";

  // O tema salvo no perfil vale para o app inteiro: "claro" liga os
  // tokens claros do theme.css via data-theme no <html>.
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "claro") root.dataset.theme = "light";
    else delete root.dataset.theme;
  }, [theme]);

  const overview = useQuery({
    queryKey: ["fin", "overview", month],
    queryFn: () => api.getOverview({ month }),
    enabled: access,
  });
  const txs = useQuery({
    queryKey: ["fin", "transactions", month],
    queryFn: () => api.listTransactions({ month }),
    enabled: access,
  });
  const cats = useQuery({
    queryKey: ["fin", "categories"],
    queryFn: () => api.listCategories({}),
    enabled: access,
  });
  const bills = useQuery({
    queryKey: ["fin", "bills", month],
    queryFn: () => api.listFixedBills({ month }),
    enabled: access,
  });
  const jars = useQuery({
    queryKey: ["fin", "jars"],
    queryFn: () => api.listJars({}),
    enabled: access,
  });

  const categories = useMemo(() => cats.data?.categories ?? [], [cats.data]);
  const ov = overview.data;
  const [showBalance, setShowBalance] = useState(true);

  // Busca do topo: procura em lançamentos do mês, contas fixas,
  // categorias e caixinhas; tocar num resultado abre o item ou a aba.
  const q = searchQuery.trim().toLowerCase();
  const searchResults = useMemo(() => {
    if (!q) return null;
    const hit = (s: string | null | undefined) =>
      (s ?? "").toLowerCase().includes(q);
    return {
      txs: (txs.data?.transactions ?? [])
        .filter((t) => hit(t.description) || hit(t.categoryName))
        .slice(0, 6),
      bills: (bills.data?.bills ?? [])
        .filter((b) => hit(b.name) || hit(b.categoryName))
        .slice(0, 6),
      cats: categories
        .filter((c) => hit(c.name))
        .slice(0, 6),
      jars: (jars.data?.jars ?? [])
        .filter((j) => hit(j.name) || hit(j.goalLabel))
        .slice(0, 6),
    };
  }, [q, txs.data, bills.data, categories, jars.data]);
  const searchTotal = searchResults
    ? searchResults.txs.length +
      searchResults.bills.length +
      searchResults.cats.length +
      searchResults.jars.length
    : 0;
  const clearSearch = () => setSearchQuery("");

  const loading =
    overview.isPending || txs.isPending || cats.isPending || bills.isPending || jars.isPending;
  const loadError =
    overview.error || txs.error || cats.error || bills.error || jars.error;

  return (
    <div className="min-h-screen bg-[var(--bg)] pb-32">
      <div aria-hidden className="app-glow">
        <span className="glow-orb" />
        <span className="glow-orb-2" />
        <span className="glow-streak" />
      </div>
      <SafeAreaTopScrim backgroundColor="var(--bg-top)" />

      {!hasToken || sessionQ.isError ? (
        <AuthScreen onAuthed={handleAuthed} />
      ) : sessionQ.isPending || !session ? (
        <p className="py-16 text-center text-[var(--dim)]">Carregando…</p>
      ) : !access ? (
        <BlockedScreen
          session={session}
          onRefresh={() => {
            void sessionQ.refetch();
          }}
          onLogout={doLogout}
        />
      ) : (
        <>
      <header className="relative z-30 mx-auto w-full max-w-3xl px-4 pt-4">
        {/* Barra do topo, como na referência: avatar do perfil (abre a
            edição do perfil), busca em pílula de vidro e dois botões
            redondos (Resumo e Contas fixas). */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            aria-label="Editar perfil da conta"
            title={profile?.name ?? "Perfil da conta"}
            onClick={() => setProfileOpen(true)}
            className="relative flex shrink-0 items-center justify-center rounded-full"
          >
            <Avatar profile={profile} sizeClass="h-11 w-11" textClass="text-sm" />
          </button>
          <div className="glass-pill flex min-w-0 flex-1 items-center gap-2 rounded-full py-1 pr-1.5 pl-4">
            <Search size={19} aria-hidden className="shrink-0 text-[var(--dim)]" />
            <label htmlFor="top-search" className="sr-only">
              Buscar no app
            </label>
            <input
              id="top-search"
              type="search"
              autoComplete="off"
              className="min-w-0 flex-1 bg-transparent text-base text-[var(--text)] outline-none placeholder:text-[var(--dim)]"
              placeholder="Buscar"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Limpar busca"
                onClick={clearSearch}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--dim)]"
              >
                <X size={15} aria-hidden />
              </button>
            )}
          </div>
          <button
            type="button"
            aria-label="Ver o resumo do mês"
            onClick={() => setTab("resumo")}
            className="glass-pill flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text)]"
          >
            <span aria-hidden className="flex items-end gap-[3px]">
              <span className="w-[3.5px] rounded-sm bg-current" style={{ height: 9 }} />
              <span className="w-[3.5px] rounded-sm bg-current" style={{ height: 15 }} />
              <span className="w-[3.5px] rounded-sm bg-current" style={{ height: 20 }} />
            </span>
          </button>
          <button
            type="button"
            aria-label="Ver as contas fixas"
            onClick={() => setTab("fixas")}
            className="glass-pill flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text)]"
          >
            <CreditCard size={21} aria-hidden />
          </button>
        </div>

        {searchResults && (
          <div
            className="card absolute inset-x-4 top-full z-40 mt-2 max-h-[62vh] overflow-y-auto p-2"
            role="region"
            aria-label="Resultados da busca"
          >
            {searchTotal === 0 ? (
              <p className="px-3 py-4 text-center text-sm text-[var(--dim)]">
                Nada encontrado para “{searchQuery.trim()}” neste mês.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {searchResults.txs.map((t) => (
                  <li key={`tx-${t.id}`}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left"
                      aria-label={`Abrir lançamento ${t.description}`}
                      onClick={() => {
                        setTxForm({ tx: t });
                        clearSearch();
                      }}
                    >
                      <span
                        aria-hidden
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                        style={{
                          backgroundColor:
                            t.kind === "entrada"
                              ? "var(--income-soft)"
                              : "var(--expense-soft)",
                          color:
                            t.kind === "entrada"
                              ? "var(--income)"
                              : "var(--expense)",
                        }}
                      >
                        {t.kind === "entrada" ? (
                          <ArrowDownLeft size={16} />
                        ) : (
                          <ArrowUpRight size={16} />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-[var(--text)]">
                          {t.description}
                        </span>
                        <span className="block text-xs text-[var(--dim)]">
                          Lançamento · {fmtDate(t.date)}
                          {t.categoryName ? ` · ${t.categoryName}` : ""}
                        </span>
                      </span>
                      <span
                        className="num shrink-0 text-sm font-bold"
                        style={{
                          color:
                            t.kind === "entrada"
                              ? "var(--income)"
                              : "var(--expense)",
                        }}
                      >
                        {t.kind === "entrada" ? "+" : "−"}{" "}
                        {fmtBRL(t.amountCents)}
                      </span>
                    </button>
                  </li>
                ))}
                {searchResults.bills.map((b) => (
                  <li key={`bill-${b.id}`}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left"
                      aria-label={`Abrir conta fixa ${b.name}`}
                      onClick={() => {
                        setTab("fixas");
                        clearSearch();
                      }}
                    >
                      <span
                        aria-hidden
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--text)]"
                      >
                        <Receipt size={16} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-[var(--text)]">
                          {b.name}
                        </span>
                        <span className="block text-xs text-[var(--dim)]">
                          Conta fixa · vence dia {b.dueDay}
                          {b.paid ? " · paga neste mês" : " · pendente"}
                        </span>
                      </span>
                      <span className="num shrink-0 text-sm font-bold text-[var(--text)]">
                        {fmtBRL(b.amountCents)}
                      </span>
                    </button>
                  </li>
                ))}
                {searchResults.jars.map((j) => (
                  <li key={`jar-${j.id}`}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left"
                      aria-label={`Abrir caixinha ${j.name}`}
                      onClick={() => {
                        setTab("caixinhas");
                        clearSearch();
                      }}
                    >
                      <span
                        aria-hidden
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white"
                        style={{ backgroundColor: j.color }}
                      >
                        <PiggyBank size={16} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-[var(--text)]">
                          {j.name}
                        </span>
                        <span className="block text-xs text-[var(--dim)]">
                          Caixinha{j.goalLabel ? ` · ${j.goalLabel}` : ""}
                        </span>
                      </span>
                      <span className="num shrink-0 text-sm font-bold text-[var(--text)]">
                        {fmtBRL(j.savedCents)}
                      </span>
                    </button>
                  </li>
                ))}
                {searchResults.cats.map((c) => (
                  <li key={`cat-${c.id}`}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left"
                      aria-label={`Abrir categoria ${c.name}`}
                      onClick={() => {
                        setTab("categorias");
                        clearSearch();
                      }}
                    >
                      <span
                        aria-hidden
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white"
                        style={{ backgroundColor: c.color }}
                      >
                        <LayoutGrid size={16} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-[var(--text)]">
                          {c.name}
                        </span>
                        <span className="block text-xs text-[var(--dim)]">
                          Categoria de {c.kind === "entrada" ? "entradas" : "gastos"}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Nome do usuário no topo da página principal, ao lado do
            seletor de mês — sem nenhuma mensagem de boas-vindas. */}
        <div className="mt-3.5 flex items-center justify-between gap-3">
          <p className="num min-w-0 truncate text-lg font-bold tracking-tight text-[var(--text)]">
            {profile?.name ?? ""}
          </p>
          <div className="glass-pill flex shrink-0 items-center gap-0.5 rounded-full p-1">
            <button
              type="button"
              aria-label="Mês anterior"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--dim)]"
              onClick={() => setMonth((m) => shiftMonth(m, -1))}
            >
              <ChevronLeft size={20} aria-hidden />
            </button>
            <h1 className="num px-1.5 text-base font-bold whitespace-nowrap text-[var(--text)]">
              {monthLabel(month)}
            </h1>
            <button
              type="button"
              aria-label="Próximo mês"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--dim)]"
              onClick={() => setMonth((m) => shiftMonth(m, 1))}
            >
              <ChevronRight size={20} aria-hidden />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4 pt-4">
        {loading && (
          <p className="py-10 text-center text-[var(--dim)]">Carregando…</p>
        )}
        {loadError && !loading && (
          <p role="alert" className="py-10 text-center font-semibold text-[var(--expense)]">
            Não foi possível carregar os dados. Feche e abra o app de novo.
          </p>
        )}

        {!loading && !loadError && tab === "resumo" && ov && (
          <div className="space-y-4">
            <section className="px-2 pt-3 text-center" aria-label="Saldo do mês">
              <p className="text-sm font-medium text-[var(--dim)]">
                Saldo do mês · {monthLabel(month)}
              </p>
              <div className="mt-1.5 flex items-center justify-center gap-2">
                <p className="num text-[54px] leading-none font-extrabold tracking-tight text-[var(--text)]">
                  {showBalance ? fmtBRL(ov.balanceCents) : "••••••"}
                </p>
                <button
                  type="button"
                  aria-label={showBalance ? "Ocultar saldo" : "Mostrar saldo"}
                  aria-pressed={!showBalance}
                  onClick={() => setShowBalance((v) => !v)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)]"
                >
                  {showBalance ? (
                    <Eye size={20} aria-hidden />
                  ) : (
                    <EyeOff size={20} aria-hidden />
                  )}
                </button>
              </div>
              <p className="mt-2 text-sm text-[var(--dim)]">
                {ov.fixedTotalCents > 0
                  ? "Já desconta suas contas fixas automaticamente."
                  : "Entradas menos todos os gastos do mês."}
              </p>
              <div className="mt-6 flex items-start justify-center gap-4 sm:gap-6">
                <QuickAction
                  label="Lançamento"
                  primary
                  onClick={() => setTxForm({ tx: null })}
                >
                  <Plus size={22} aria-hidden />
                </QuickAction>
                <QuickAction label="Fixas" onClick={() => setTab("fixas")}>
                  <Receipt size={20} aria-hidden />
                </QuickAction>
                <QuickAction
                  label="Caixinhas"
                  onClick={() => setTab("caixinhas")}
                >
                  <PiggyBank size={20} aria-hidden />
                </QuickAction>
                <QuickAction
                  label="Categorias"
                  onClick={() => setTab("categorias")}
                >
                  <LayoutGrid size={20} aria-hidden />
                </QuickAction>
              </div>
            </section>

            <section
              className="card p-5"
              aria-label="Entradas e gastos do mês"
            >
              <div className="grid grid-cols-2 gap-3">
                <div
                  className="rounded-3xl p-4"
                  style={{ backgroundColor: "var(--income-soft)" }}
                >
                  <p className="text-[13px] font-medium text-[var(--dim)]">
                    Entradas
                  </p>
                  <p
                    className="num mt-1 text-xl font-bold"
                    style={{ color: "var(--income)" }}
                  >
                    {fmtBRL(ov.incomeCents)}
                  </p>
                </div>
                <div
                  className="rounded-3xl p-4"
                  style={{ backgroundColor: "var(--expense-soft)" }}
                >
                  <p className="text-[13px] font-medium text-[var(--dim)]">
                    Gastos totais
                  </p>
                  <p
                    className="num mt-1 text-xl font-bold"
                    style={{ color: "var(--expense)" }}
                  >
                    {fmtBRL(ov.expenseCents)}
                  </p>
                </div>
              </div>
              {ov.fixedTotalCents > 0 && (
                <div className="mt-3 rounded-2xl bg-[var(--surface-2)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]">
                  <span className="font-semibold text-[var(--text)]">{fmtBRL(ov.expenseCents)}</span>
                  {" = "}
                  {fmtBRL(ov.transactionExpenseCents)} em lançamentos
                  {" + "}
                  <span className="font-semibold text-[var(--text)]">{fmtBRL(ov.fixedTotalCents)} em contas fixas</span>
                </div>
              )}
            </section>

            <section
              className="card p-6"
              aria-label="Contas fixas do mês"
            >
              <div className="flex items-baseline justify-between">
                <h2 className="num text-base font-semibold tracking-tight text-[var(--text)]">
                  Contas fixas
                </h2>
                <button
                  type="button"
                  className="text-sm font-medium text-[var(--dim)] underline-offset-4 hover:underline"
                  onClick={() => setTab("fixas")}
                >
                  Ver todas
                </button>
              </div>
              {ov.fixedCount === 0 ? (
                <p className="mt-2 text-sm text-[var(--dim)]">
                  Nenhuma conta fixa cadastrada ainda. Quando cadastrar, ela entra sozinha no saldo e nos gastos de todo mês.
                </p>
              ) : (
                <>
                  <p className="num mt-3 text-2xl font-bold tracking-tight text-[var(--text)]">
                    {fmtBRL(ov.fixedTotalCents)}
                    <span className="text-base font-medium text-[var(--dim)]">
                      {" "}/ mês
                    </span>
                  </p>
                  <p className="mt-1.5 text-sm text-[var(--dim)]">
                    Já incluído nos gastos e no saldo acima · {ov.fixedPaidCount} de {ov.fixedCount} pagas ·{" "}
                    {fmtBRL(ov.fixedPaidCents)} já pagos
                    {ov.fixedTotalCents - ov.fixedPaidCents > 0 &&
                      ` · faltam ${fmtBRL(ov.fixedTotalCents - ov.fixedPaidCents)}`}
                  </p>
                </>
              )}
            </section>

            {ov.expensesByCategory.length > 0 && (
              <section
                className="card p-5"
                aria-label="Gastos por categoria"
              >
                <h2 className="num text-base font-semibold tracking-tight text-[var(--text)]">
                  Gastos por categoria
                </h2>
                <p className="mt-1 text-sm text-[var(--dim)]">Inclui lançamentos e contas fixas.</p>
                <div className="relative mx-auto mt-2 h-[190px] w-full max-w-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={ov.expensesByCategory}
                        dataKey="totalCents"
                        nameKey="name"
                        innerRadius={64}
                        outerRadius={86}
                        paddingAngle={2}
                        stroke={theme === "claro" ? "#ffffff" : "#12122e"}
                        strokeWidth={2}
                        isAnimationActive={false}
                      >
                        {ov.expensesByCategory.map((c) => (
                          <Cell key={c.name} fill={c.color} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-xs font-medium text-[var(--dim)]">
                      Gastos
                    </span>
                    <span className="num text-xl font-extrabold text-[var(--text)]">
                      {fmtBRL(ov.expenseCents)}
                    </span>
                  </div>
                </div>
                <ul className="mt-3 space-y-2.5">
                  {ov.expensesByCategory.map((c) => (
                    <li
                      key={c.name}
                      className="flex items-baseline justify-between text-sm"
                    >
                      <span className="font-semibold text-[var(--text)]">
                        <span
                          aria-hidden
                          className="mr-2 inline-block h-2.5 w-2.5 rounded-full align-middle"
                          style={{ backgroundColor: c.color }}
                        />
                        {c.name}
                        <span className="ml-2 font-medium text-[var(--dim)]">
                          {ov.expenseCents > 0
                            ? `${Math.round((c.totalCents / ov.expenseCents) * 100)}%`
                            : ""}
                        </span>
                      </span>
                      <span className="num font-bold text-[var(--text)]">
                        {fmtBRL(c.totalCents)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {ov.jars.length > 0 && (
              <section
                className="card p-5"
                aria-label="Caixinhas"
              >
                <div className="flex items-baseline justify-between">
                  <h2 className="num text-base font-semibold tracking-tight text-[var(--text)]">
                    Caixinhas
                  </h2>
                  <button
                    type="button"
                    className="text-sm font-bold text-[var(--accent)]"
                    onClick={() => setTab("caixinhas")}
                  >
                    Abrir caixinhas
                  </button>
                </div>
                <ul className="mt-2 divide-y divide-[var(--border)]">
                  {ov.jars.map((j) => (
                    <li
                      key={j.id}
                      className="flex items-center justify-between py-2.5"
                    >
                      <span className="font-semibold text-[var(--text)]">
                        <span
                          aria-hidden
                          className="mr-2 inline-block h-3 w-3 rounded-full align-middle"
                          style={{ backgroundColor: j.color }}
                        />
                        {j.name}
                        {j.goalLabel ? (
                          <span className="block pl-5 text-sm font-normal text-[var(--dim)]">
                            {j.goalLabel}
                          </span>
                        ) : null}
                      </span>
                      <span className="num font-bold text-[var(--text)]">
                        {fmtBRL(j.savedCents)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section
              className="card p-5"
              aria-label="Últimos lançamentos"
            >
              <h2 className="num text-base font-semibold tracking-tight text-[var(--text)]">
                Últimos lançamentos
              </h2>
              {ov.recent.length === 0 ? (
                <p className="mt-2 text-sm text-[var(--dim)]">
                  Nenhum lançamento neste mês ainda. Toque em “Novo
                  lançamento” para começar.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {ov.recent.map((tx) => (
                    <TxRow
                      key={tx.id}
                      tx={tx}
                      onEdit={() => setTxForm({ tx })}
                    />
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {!loading && !loadError && tab === "lancamentos" && (
          <div className="space-y-4">
            <button
              type="button"
              className={primaryBtn}
              onClick={() => setTxForm({ tx: null })}
            >
              + Novo lançamento
            </button>
            <section
              className="card px-5 py-2"
              aria-label={`Lançamentos de ${monthLabel(month)}`}
            >
              {(txs.data?.transactions.length ?? 0) === 0 ? (
                <p className="py-6 text-center text-[var(--dim)]">
                  Nenhum lançamento neste mês.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {(txs.data?.transactions ?? []).map((tx) => (
                    <TxRow
                      key={tx.id}
                      tx={tx}
                      onEdit={() => setTxForm({ tx })}
                    />
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {!loading && !loadError && tab === "fixas" && (
          <div className="space-y-4">
            <section
              className="card p-6"
              aria-label="Total das contas fixas"
            >
              <p className="text-[13px] font-medium tracking-wide text-[var(--dim)] uppercase">
                Total mensal das contas fixas ativas
              </p>
              <p className="num mt-2 text-3xl font-bold tracking-tight text-[var(--text)]">
                {fmtBRL(bills.data?.totalCents ?? 0)}
              </p>
              <p className="mt-2 text-sm text-[var(--dim)]">
                Esse total já entra automaticamente nos gastos e no saldo do Resumo, todo mês.
              </p>
              <button
                type="button"
                className={primaryBtn + " mt-4"}
                onClick={() => setBillFormOpen(true)}
              >
                + Nova conta fixa
              </button>
            </section>
            <section
              className="card px-5 py-1"
              aria-label="Lista de contas fixas"
            >
              {(bills.data?.bills.length ?? 0) === 0 ? (
                <p className="py-6 text-center text-[var(--dim)]">
                  Nenhuma conta fixa cadastrada. Cadastre aluguel, internet,
                  energia e outras contas que se repetem todo mês.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {(bills.data?.bills ?? []).map((b) => (
                    <BillRow
                      key={b.id}
                      bill={b}
                      month={month}
                      categories={categories}
                    />
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {!loading && !loadError && tab === "caixinhas" && (
          <div className="space-y-4">
            {(jars.data?.jars ?? []).map((j) => (
              <JarCard key={j.id} jar={j} />
            ))}
            {(jars.data?.jars.length ?? 0) === 0 && (
              <p className="py-6 text-center text-[var(--dim)]">
                Nenhuma caixinha ainda.
              </p>
            )}
            <button
              type="button"
              className={primaryBtn}
              onClick={() => setJarFormOpen(true)}
            >
              + Nova caixinha
            </button>
          </div>
        )}

        {!loading && !loadError && tab === "categorias" && (
          <div className="space-y-4">
            {(["gasto", "entrada"] as Kind[]).map((kind) => (
              <section
                key={kind}
                className="card p-5"
                aria-label={
                  kind === "gasto"
                    ? "Categorias de gastos"
                    : "Categorias de entradas"
                }
              >
                <div className="flex items-baseline justify-between">
                  <h2 className="num text-base font-semibold tracking-tight text-[var(--text)]">
                    {kind === "gasto"
                      ? "Categorias de gastos"
                      : "Categorias de entradas"}
                  </h2>
                  <button
                    type="button"
                    className="text-sm font-bold text-[var(--accent)]"
                    onClick={() => setCatForm({ cat: null, kind })}
                  >
                    + Nova
                  </button>
                </div>
                {categories.filter((c) => c.kind === kind).length === 0 ? (
                  <p className="mt-2 text-sm text-[var(--dim)]">
                    Nenhuma categoria ainda. Toque em “+ Nova” para criar a
                    primeira.
                  </p>
                ) : (
                  <ul className="mt-2 divide-y divide-[var(--border)]">
                    {categories
                      .filter((c) => c.kind === kind)
                      .map((c) => (
                        <li
                          key={c.id}
                          className="flex items-center justify-between py-2.5"
                        >
                          <span className="font-semibold text-[var(--text)]">
                            <span
                              aria-hidden
                              className="mr-2 inline-block h-3 w-3 rounded-full align-middle"
                              style={{ backgroundColor: c.color }}
                            />
                            {c.name}
                          </span>
                          <button
                            type="button"
                            className={ghostBtn}
                            onClick={() => setCatForm({ cat: c, kind })}
                          >
                            Editar
                          </button>
                        </li>
                      ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        )}
      </main>

      <nav
        aria-label="Seções do app"
        className="fixed inset-x-0 bottom-0 z-40 pb-safe"
      >
        <div className="mx-auto w-full max-w-md px-4 pb-3">
          <div className="nav-glass grid grid-cols-5 gap-0.5 rounded-full p-1.5">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setTab(t.id)}
                  className="flex flex-col items-center gap-0.5 rounded-full px-0.5 py-2 text-[10px] leading-tight font-semibold"
                  style={{
                    // Tema escuro: barra branca, aba ativa preta. Tema
                    // claro: barra escura, aba ativa branca.
                    backgroundColor: active
                      ? theme === "claro"
                        ? "#ffffff"
                        : "#101014"
                      : "transparent",
                    color: active
                      ? theme === "claro"
                        ? "#101014"
                        : "#ffffff"
                      : theme === "claro"
                        ? "#a9a9b8"
                        : "#43434e",
                    boxShadow: active
                      ? "inset 0 1px 0 rgba(255,255,255,0.25), 0 6px 16px rgba(0,0,0,0.3)"
                      : undefined,
                  }}
                >
                  <Icon
                    size={21}
                    strokeWidth={active ? 2.4 : 2}
                    aria-hidden
                  />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      {txForm && (
        <TransactionForm
          categories={categories}
          initial={txForm.tx}
          defaultDate={
            month === currentMonth()
              ? todayStr()
              : `${month}-01`
          }
          onClose={() => setTxForm(null)}
        />
      )}
      {billFormOpen && (
        <BillForm
          categories={categories}
          initial={null}
          onClose={() => setBillFormOpen(false)}
        />
      )}
      {jarFormOpen && (
        <JarForm initial={null} onClose={() => setJarFormOpen(false)} />
      )}
      {catForm && (
        <CategoryForm
          initial={catForm.cat}
          defaultKind={catForm.kind}
          onClose={() => setCatForm(null)}
        />
      )}
      {profileOpen && profile && session && (
        <ProfileSheet
          profile={profile}
          session={session}
          onClose={() => setProfileOpen(false)}
          onOpenSubscription={() => {
            setProfileOpen(false);
            setSubscriptionOpen(true);
          }}
          onOpenAdmin={() => {
            setProfileOpen(false);
            setAdminOpen(true);
          }}
          onLogout={doLogout}
        />
      )}
      {subscriptionOpen && session && (
        <SubscriptionSheet
          session={session}
          onClose={() => setSubscriptionOpen(false)}
        />
      )}
      {adminOpen && <AdminSheet onClose={() => setAdminOpen(false)} />}
        </>
      )}
    </div>
  );
}
