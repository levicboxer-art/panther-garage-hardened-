"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Loader2, Pencil, RefreshCw, Wallet, XCircle } from "lucide-react";

type Role = "BOSS" | "EMPLOYEE";
type Expense = {
  id: string; category: string; description: string; amount: number; expense_date: string;
  payment_method: string; reference: string | null; status: "PENDING" | "APPROVED" | "REJECTED";
  recorded_by: string | null; created_at: string; approved_at: string | null;
  recorder?: { full_name: string } | null;
};
const CATEGORIES = ["Rent", "Electricity", "Internet", "Salaries", "Transport", "Maintenance", "Administration", "Other"];
const METHODS = ["CASH", "MOBILE_MONEY", "BANK_TRANSFER", "CARD"];
const money = (value: number) => new Intl.NumberFormat("en-RW", { style: "currency", currency: "RWF", maximumFractionDigits: 0 }).format(Number(value) || 0);
const time = (value: string) => new Intl.DateTimeFormat("en-RW", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const today = () => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kigali", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (key: string) => parts.find((item) => item.type === key)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};
const blank = () => ({ amount: "", expense_date: today(), category: CATEGORIES[0], description: "", payment_method: METHODS[0], reference: "" });

export default function ExpensesWorkspace({ role }: { role: Role }) {
  const isBoss = role === "BOSS";
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [form, setForm] = useState(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (append = false, cursor: string | null = null) => {
    if (append && !cursor) return;
    setError("");
    if (append) setLoadingMore(true); else setLoading(true);
    try {
      const url = append ? `/api/expenses?cursor=${encodeURIComponent(cursor!)}` : "/api/expenses";
      const response = await fetch(url, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to load expenses.");
      const rows = result.expenses || [];
      setExpenses((current) => append ? [...current, ...rows] : rows);
      setNextCursor(typeof result.next_cursor === "string" ? result.next_cursor : null);
      setHasMore(Boolean(result.has_more && result.next_cursor));
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load expenses."); }
    finally { setLoading(false); setLoadingMore(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    const response = await fetch("/api/expenses", {
      method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(editing ? { action: "edit", expense_id: editing, ...form, amount: Number(form.amount), reference: form.reference || null } : { ...form, amount: Number(form.amount), reference: form.reference || null }),
    });
    const result = await response.json(); setBusy(false);
    if (!response.ok) { setError(result.error || "Expense could not be saved."); return; }
    setNotice(result.message || "Expense saved."); setForm(blank()); setEditing(null); await load();
  }
  function edit(expense: Expense) {
    setEditing(expense.id);
    setForm({ amount: String(expense.amount), expense_date: expense.expense_date, category: expense.category, description: expense.description, payment_method: expense.payment_method, reference: expense.reference || "" });
    setError(""); setNotice(""); window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function review(expense: Expense, approve: boolean) {
    setBusy(true); setError(""); setNotice("");
    const response = await fetch("/api/expenses", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "review", expense_id: expense.id, approve }) });
    const result = await response.json(); setBusy(false);
    if (!response.ok) setError(result.error || "Expense review failed."); else { setNotice(result.message || "Expense reviewed."); await load(); }
  }
  function cancelEdit() { setEditing(null); setForm(blank()); }
  const fields = <>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-xs muted">Amount (RWF)<input className="field mt-1" type="number" min="0.01" max="100000000" step="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="e.g. 25000" /></label>
      <label className="text-xs muted">Expense date<input className="field mt-1" type="date" required value={form.expense_date} onChange={(e) => setForm({ ...form, expense_date: e.target.value })} /></label>
    </div>
    <label className="block text-xs muted">Category<select className="field mt-1" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map((category) => <option key={category}>{category}</option>)}</select></label>
    <label className="block text-xs muted">Description / comments<textarea className="field mt-1 min-h-20" required minLength={1} maxLength={1000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What was this expense for?" /></label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-xs muted">Payment method<select className="field mt-1" value={form.payment_method} onChange={(e) => setForm({ ...form, payment_method: e.target.value })}>{METHODS.map((method) => <option key={method} value={method}>{method.replaceAll("_", " ")}</option>)}</select></label>
      <label className="text-xs muted">Reference (optional)<input className="field mt-1" maxLength={200} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="Receipt / transaction reference" /></label>
    </div>
  </>;

  return <section className="space-y-4">
    <header className="card flex flex-wrap items-center gap-3 p-5 md:p-6">
      <div className="grid h-10 w-10 place-items-center rounded-xl bg-lime/10 text-lime"><Wallet className="h-5 w-5" /></div>
      <div className="min-w-0"><h2 className="text-lg font-bold">Expense register</h2><p className="muted text-sm">{isBoss ? "Review submissions and maintain the full garage expense register." : "Submit an expense and track only your own submissions."}</p></div>
      <button type="button" onClick={() => { setLoading(true); void load(); }} className="btn btn-ghost ml-auto" disabled={loading}><RefreshCw className="h-4 w-4" /> Refresh</button>
    </header>
    {error && <div className="card border-red-300/30 p-4 text-sm text-red-200" role="alert">{error}</div>}
    {notice && <div className="card border-lime/30 p-4 text-sm text-lime" role="status">{notice}</div>}
    <div className="grid gap-4 xl:grid-cols-[.78fr_1.22fr]">
      <form onSubmit={submit} className="card space-y-3 p-5 md:p-6">
        <div><h3 className="font-bold">{editing ? "Edit expense details" : "Submit garage expense"}</h3><p className="muted mt-1 text-xs">Expense date is when it occurred; recorded time is set automatically when submitted.</p></div>
        {fields}
        <div className="flex flex-wrap gap-2"><button type="submit" className="btn btn-primary" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{editing ? "Save expense changes" : "Submit expense"}</button>{editing && <button type="button" className="btn btn-ghost" onClick={cancelEdit} disabled={busy}>Cancel edit</button>}</div>
        <p className="muted text-[11px]">{isBoss ? "Boss-submitted expenses are approved immediately." : "Your submission is pending Boss review. Submitted expenses cannot be edited by staff."}</p>
      </form>
      <div className="card overflow-hidden">
        <div className="border-b border-line p-5"><h3 className="font-bold">{isBoss ? "All expenses" : "My expense submissions"}</h3><p className="muted mt-1 text-xs">{expenses.length} entries loaded{hasMore ? " · more available" : " · all matching entries loaded"} · expense date and recorded timestamp are shown separately.</p></div>
        {loading ? <p className="muted p-6 text-center"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading expenses…</p> : !expenses.length ? <p className="muted p-6 text-sm">No expenses recorded yet.</p> : <div className="divide-y divide-line">{expenses.map((expense) => <article key={expense.id} className="p-4 md:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><div className="font-semibold">{expense.description}</div><div className="mt-1 text-xs muted">{expense.category} · {expense.payment_method.replaceAll("_", " ")}{expense.reference ? ` · Ref ${expense.reference}` : ""}</div>{isBoss && <div className="mt-1 text-xs muted">Submitted by {expense.recorder?.full_name || "Staff"}</div>}</div><div className="text-right"><div className="font-bold lime">{money(Number(expense.amount))}</div><span className={`badge mt-1 ${expense.status === "PENDING" ? "badge-red" : ""}`}>{expense.status}</span></div></div>
          <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2"><div className="rounded-lg border border-white/[.08] p-2"><span className="tag">Expense date</span><div className="mt-1 font-medium">{expense.expense_date}</div></div><div className="rounded-lg border border-white/[.08] p-2"><span className="tag">Recorded at</span><div className="mt-1 font-medium">{time(expense.created_at)}</div></div></div>
          {expense.status !== "PENDING" && expense.approved_at && <p className="muted mt-2 text-[11px]">Reviewed {time(expense.approved_at)}</p>}
          {isBoss && <div className="mt-3 flex flex-wrap gap-2"><button type="button" className="pill" onClick={() => edit(expense)} disabled={busy}><Pencil size={13} /> Edit details</button>{expense.status === "PENDING" && <><button type="button" className="pill" onClick={() => void review(expense, true)} disabled={busy}><CheckCircle2 size={13} /> Approve</button><button type="button" className="pill" onClick={() => void review(expense, false)} disabled={busy}><XCircle size={13} /> Reject</button></>}</div>}
        </article>)}</div>}
        {!loading && hasMore && <div className="border-t border-line p-4 text-center"><button type="button" className="btn btn-ghost" onClick={() => void load(true, nextCursor)} disabled={loadingMore}>{loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}{loadingMore ? "Loading…" : "Load 50 more expenses"}</button></div>}
      </div>
    </div>
  </section>;
}
