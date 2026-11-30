"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardCheck, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";

type RefundRow = { id?: string; payment_method: "CASH" | "MOBILE_MONEY"; amount: string | number; reference?: string | null; reason: string };
type CountEntry = { counted_quantity: string | number; explanation?: string | null };
type ReviewData = {
  date: string;
  timezone: string;
  source_note: string;
  summary: {
    completed_invoice_count: number; invoice_total: number; invoice_recorded_collections: number; receivables_created: number;
    voided_invoice_count: number; cash_collected: number; mobile_money_collected: number;
    other_payment_method_collections: number; credit_method_amount_paid_unattributed: number;
    cash_refunds_declared: number; mobile_money_refunds_declared: number; expected_cash_net: number; expected_mobile_money_net: number;
  };
  payment_methods: { method: string; invoices: number; amount_paid: number; invoice_total: number }[];
  stock_movements: { id: string; product_name: string; sku: string | null; movement_type: string; quantity_delta: number; reason: string | null; created_at: string }[];
  stock_movement_summary: { movement_type: string; records: number; net_units: number }[];
  book_stock: { product_id: string; name: string; sku: string; expected_quantity: number }[];
  review: null | {
    id: string; status: "DRAFT" | "SIGNED_OFF"; cash_counted: number | null; mobile_money_counted: number | null;
    cash_variance_explanation: string | null; mobile_money_variance_explanation: string | null; notes: string | null;
    reviewed_at: string; signed_off_at: string | null; reviewer?: { full_name: string } | null;
    refunds: RefundRow[]; stock_counts: { product_id: string; counted_quantity: number; expected_quantity: number; variance: number; explanation: string | null }[];
    audit: { id: string; action: string; actor_id: string; actor?: { full_name: string } | null; recorded_at: string }[];
  };
};

type Props = { role: "BOSS" | "EMPLOYEE" };
const money = (value: number) => new Intl.NumberFormat("en-RW", { style: "currency", currency: "RWF", maximumFractionDigits: 0 }).format(Number(value) || 0);
const number = (value: unknown) => Number(value) || 0;
function todayInKigali() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kigali", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (kind: string) => parts.find((entry) => entry.type === kind)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export default function DailyReconciliationWorkspace({ role }: Props) {
  const [date, setDate] = useState(todayInKigali);
  const [data, setData] = useState<ReviewData | null>(null);
  const [cashCounted, setCashCounted] = useState("");
  const [mobileCounted, setMobileCounted] = useState("");
  const [cashReason, setCashReason] = useState("");
  const [mobileReason, setMobileReason] = useState("");
  const [refunds, setRefunds] = useState<RefundRow[]>([]);
  const [counts, setCounts] = useState<Record<string, CountEntry>>({});
  const [notes, setNotes] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/daily-reconciliation?date=${encodeURIComponent(date)}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load the daily reconciliation.");
      const next = body as ReviewData;
      setData(next);
      const review = next.review;
      setCashCounted(review?.cash_counted == null ? "" : String(review.cash_counted));
      setMobileCounted(review?.mobile_money_counted == null ? "" : String(review.mobile_money_counted));
      setCashReason(review?.cash_variance_explanation || "");
      setMobileReason(review?.mobile_money_variance_explanation || "");
      setRefunds((review?.refunds || []).map((row) => ({ ...row, amount: String(row.amount) })));
      setCounts(Object.fromEntries((review?.stock_counts || []).map((row) => [row.product_id, { counted_quantity: String(row.counted_quantity), explanation: row.explanation || "" }])));
      setNotes(review?.notes || "");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load the daily reconciliation.");
      setData(null);
    } finally { setLoading(false); }
  }, [date]);

  useEffect(() => { void load(); }, [load]);

  const locked = data?.review?.status === "SIGNED_OFF";
  const refundCash = refunds.filter((row) => row.payment_method === "CASH").reduce((sum, row) => sum + number(row.amount), 0);
  const refundMobile = refunds.filter((row) => row.payment_method === "MOBILE_MONEY").reduce((sum, row) => sum + number(row.amount), 0);
  const expectedCash = (data?.summary.cash_collected || 0) - refundCash;
  const expectedMobile = (data?.summary.mobile_money_collected || 0) - refundMobile;
  const cashVariance = cashCounted.trim() === "" ? null : number(cashCounted) - expectedCash;
  const mobileVariance = mobileCounted.trim() === "" ? null : number(mobileCounted) - expectedMobile;
  const enteredCounts = Object.entries(counts).filter(([, row]) => String(row.counted_quantity).trim() !== "");
  const filteredProducts = useMemo(() => (data?.book_stock || []).filter((product) =>
    !productSearch.trim() || `${product.name} ${product.sku}`.toLowerCase().includes(productSearch.trim().toLowerCase())), [data?.book_stock, productSearch]);

  async function save(signOff: boolean) {
    if (!data) return;
    setSaving(true); setError(""); setNotice("");
    const refundPayload = refunds.filter((row) => String(row.amount).trim() !== "" || row.reason.trim() || (row.reference || "").trim()).map((row) => ({
      payment_method: row.payment_method,
      amount: Number(row.amount),
      reference: row.reference || "",
      reason: row.reason,
    }));
    const stockPayload = enteredCounts.map(([product_id, row]) => ({
      product_id,
      counted_quantity: Number(row.counted_quantity),
      explanation: row.explanation || "",
    }));
    try {
      const response = await fetch("/api/daily-reconciliation", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          business_date: date,
          cash_counted: cashCounted,
          mobile_money_counted: mobileCounted,
          cash_variance_explanation: cashReason,
          mobile_money_variance_explanation: mobileReason,
          refunds: refundPayload,
          stock_counts: stockPayload,
          notes,
          sign_off: signOff,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not save the daily review.");
      setNotice(signOff ? "Daily reconciliation signed off and locked." : "Draft saved. It remains editable until signed off.");
      await load();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save the daily review.");
    } finally { setSaving(false); }
  }

  if (role !== "BOSS") return <section className="card p-5">Daily reconciliation is available to the BOSS only.</section>;

  return <section className="space-y-4" aria-labelledby="daily-reconciliation-title">
    <div className="card p-5 md:p-6">
      <div className="flex flex-wrap items-start gap-3">
        <div className="grid h-10 w-10 place-items-center rounded-xl bg-lime/10 text-lime"><ClipboardCheck size={20} /></div>
        <div className="min-w-0 flex-1">
          <div className="tag">BOSS CONTROL · KIGALI BUSINESS DATE</div>
          <h2 id="daily-reconciliation-title" className="mt-1 text-xl font-bold">Daily reconciliation review</h2>
          <p className="muted mt-1 text-xs">Compare recorded invoice collections with counted amounts and enter product counts. Every variance needs an explanation before it can be saved.</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="reconciliation-date">Business date</label>
          <input id="reconciliation-date" className="field !w-auto" type="date" value={date} max={todayInKigali()} onChange={(event) => setDate(event.target.value)} />
          <button type="button" onClick={() => void load()} disabled={loading || saving} className="btn btn-ghost" aria-label="Refresh daily reconciliation"><RefreshCw size={15} /></button>
        </div>
      </div>
      {data?.review && <div className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-xs ${locked ? "border-lime/30 bg-lime/5" : "border-amber-300/25 bg-amber-300/5"}`}>
        <span className="flex items-center gap-2">{locked ? <CheckCircle2 size={15} className="lime" /> : <AlertTriangle size={15} className="text-amber-200" />}<b>{locked ? "SIGNED OFF · LOCKED" : "DRAFT · NOT SIGNED OFF"}</b></span>
        <span className="muted">Reviewed by {data.review.reviewer?.full_name || "Boss"} · {new Date(data.review.reviewed_at).toLocaleString()}{data.review.signed_off_at ? ` · Signed off ${new Date(data.review.signed_off_at).toLocaleString()}` : ""}</span>
      </div>}
      {error && <p className="mt-3 text-sm text-red-300" role="alert">{error}</p>}{notice && <p className="mt-3 text-sm text-lime" role="status">{notice}</p>}
    </div>

    {loading && !data ? <div className="card p-6 text-center muted"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading daily source records…</div> : data && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ["Completed invoices", `${data.summary.completed_invoice_count}`, `Voided separately: ${data.summary.voided_invoice_count}`],
          ["Invoiced total", money(data.summary.invoice_total), "Completed invoices created on this date"],
          ["Cash recorded", money(data.summary.cash_collected), "Invoice-recorded amount_paid · not a till count"],
          ["Mobile money recorded", money(data.summary.mobile_money_collected), "Invoice-recorded amount_paid · not a settlement feed"],
          ["Receivables created", money(data.summary.receivables_created), "Balances on invoices created this date"],
          ["Other recorded methods", money(data.summary.other_payment_method_collections), "Bank transfer and card amounts"],
          ["Credit-method amount paid", money(data.summary.credit_method_amount_paid_unattributed), "No channel is stored for partial credit payments"],
          ["Refunds declared", money(data.summary.cash_refunds_declared + data.summary.mobile_money_refunds_declared), "Closeout declarations · not posted refunds"],
        ].map(([label, value, caption]) => <div className="rounded-xl border border-white/[.08] bg-white/[.02] p-4" key={String(label)}><div className="text-xs muted">{label}</div><div className="stat mt-2 text-xl">{value}</div><div className="mt-1 text-[10px] muted">{caption}</div></div>)}
      </div>
      <p className="card p-4 text-xs muted">{data.source_note} Refund declarations in this review are closeout notes only: they do not reverse an invoice or return stock. Physical counts are review evidence only and do not adjust inventory.</p>

      <div className="card space-y-4 p-5 md:p-6">
        <div><h3 className="font-bold">Cash and mobile-money reconciliation</h3><p className="muted mt-1 text-xs">Expected cash/mobile figures are recorded invoice payments minus declared refunds. Explain any difference from your till count or mobile-money statement.</p></div>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-white/[.08] p-4">
            <div className="flex justify-between gap-3 text-sm"><span>Expected cash net</span><b>{money(expectedCash)}</b></div>
            <label className="mt-3 block text-xs muted">Cash physically counted (RWF)<input className="field mt-1" type="number" min="0" step="1" value={cashCounted} disabled={locked} onChange={(event) => setCashCounted(event.target.value)} /></label>
            {cashVariance !== null && Math.abs(cashVariance) > 0.01 && <><p className="mt-2 text-xs text-amber-200">Variance: {money(cashVariance)}</p><label className="mt-2 block text-xs muted">Required explanation<input className="field mt-1" minLength={10} maxLength={1000} value={cashReason} disabled={locked} onChange={(event) => setCashReason(event.target.value)} placeholder="Explain the difference (at least 10 characters)" /></label></>}
          </div>
          <div className="rounded-xl border border-white/[.08] p-4">
            <div className="flex justify-between gap-3 text-sm"><span>Expected mobile-money net</span><b>{money(expectedMobile)}</b></div>
            <label className="mt-3 block text-xs muted">Mobile-money statement total (RWF)<input className="field mt-1" type="number" min="0" step="1" value={mobileCounted} disabled={locked} onChange={(event) => setMobileCounted(event.target.value)} /></label>
            {mobileVariance !== null && Math.abs(mobileVariance) > 0.01 && <><p className="mt-2 text-xs text-amber-200">Variance: {money(mobileVariance)}</p><label className="mt-2 block text-xs muted">Required explanation<input className="field mt-1" minLength={10} maxLength={1000} value={mobileReason} disabled={locked} onChange={(event) => setMobileReason(event.target.value)} placeholder="Explain the difference (at least 10 characters)" /></label></>}
          </div>
        </div>

        <div className="rounded-xl border border-white/[.08] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="text-sm font-semibold">Refunds declared for closeout</h4><p className="muted mt-1 text-[11px]">Each entry needs a method, amount and reason. These notes reduce expected closeout cash but do not issue a refund.</p></div><button type="button" className="btn btn-ghost text-xs" disabled={locked} onClick={() => setRefunds((current) => [...current, { payment_method: "CASH", amount: "", reference: "", reason: "" }])}><Plus size={14} /> Add refund</button></div>
          {refunds.length > 0 && <div className="mt-3 space-y-3">{refunds.map((refund, index) => <div key={refund.id || index} className="grid gap-2 rounded-lg border border-line p-3 md:grid-cols-[150px_130px_1fr_1.5fr_auto]">
            <label className="text-[11px] muted">Method<select className="field mt-1" value={refund.payment_method} disabled={locked} onChange={(event) => setRefunds((rows) => rows.map((row, i) => i === index ? { ...row, payment_method: event.target.value as RefundRow["payment_method"] } : row))}><option value="CASH">Cash</option><option value="MOBILE_MONEY">Mobile money</option></select></label>
            <label className="text-[11px] muted">Amount<input className="field mt-1" type="number" min="1" step="1" value={refund.amount} disabled={locked} onChange={(event) => setRefunds((rows) => rows.map((row, i) => i === index ? { ...row, amount: event.target.value } : row))} /></label>
            <label className="text-[11px] muted">Invoice / reference (optional)<input className="field mt-1" maxLength={120} value={refund.reference || ""} disabled={locked} onChange={(event) => setRefunds((rows) => rows.map((row, i) => i === index ? { ...row, reference: event.target.value } : row))} /></label>
            <label className="text-[11px] muted">Reason (required)<input className="field mt-1" minLength={10} maxLength={1000} value={refund.reason} disabled={locked} onChange={(event) => setRefunds((rows) => rows.map((row, i) => i === index ? { ...row, reason: event.target.value } : row))} /></label>
            <button type="button" disabled={locked} className="btn btn-ghost self-end text-red-300" aria-label="Remove refund" onClick={() => setRefunds((rows) => rows.filter((_, i) => i !== index))}><Trash2 size={15} /></button>
          </div>)}</div>}
        </div>
      </div>

      <div className="card space-y-4 p-5 md:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><h3 className="font-bold">Physical stock count</h3><p className="muted mt-1 text-xs">Book quantity is reconstructed at the end of the selected Kigali business day from current batch stock and later movement records.</p><p className="mt-1 text-[11px] muted">Counted {enteredCounts.length} of {data.book_stock.length} active products. Only entered rows are counted; unentered products are not implied to match.</p></div><input className="field !w-60" type="search" placeholder="Filter product or SKU" value={productSearch} onChange={(event) => setProductSearch(event.target.value)} /></div>
        <div className="max-h-[480px] overflow-auto rounded-lg border border-line">
          <table><thead className="sticky top-0 bg-[#101010]"><tr><th>PRODUCT / SKU</th><th>BOOK QTY</th><th>PHYSICAL COUNT</th><th>VARIANCE</th><th>EXPLANATION IF DIFFERENT</th></tr></thead>
            <tbody>{filteredProducts.map((product) => {
              const row = counts[product.product_id] || { counted_quantity: "", explanation: "" };
              const variance = String(row.counted_quantity).trim() === "" ? null : number(row.counted_quantity) - product.expected_quantity;
              return <tr key={product.product_id}><td><div className="font-semibold text-xs">{product.name}</div><div className="muted text-[10px]">{product.sku}</div></td><td>{product.expected_quantity}</td><td><input className="field !w-28" type="number" min="0" step="1" value={row.counted_quantity} disabled={locked} aria-label={`Physical count for ${product.name}`} onChange={(event) => setCounts((current) => ({ ...current, [product.product_id]: { ...row, counted_quantity: event.target.value } }))} /></td><td className={variance && variance !== 0 ? "text-amber-200" : "muted"}>{variance === null ? "—" : variance > 0 ? `+${variance}` : variance}</td><td>{variance !== null && variance !== 0 ? <input className="field min-w-56" minLength={10} maxLength={1000} value={row.explanation || ""} disabled={locked} placeholder="Explain variance (10+ characters)" onChange={(event) => setCounts((current) => ({ ...current, [product.product_id]: { ...row, explanation: event.target.value } }))} /> : <span className="muted text-xs">{variance === 0 ? "Matches book quantity" : "Enter count to compare"}</span>}</td></tr>;
            })}</tbody>
          </table>
          {!filteredProducts.length && <p className="muted p-4 text-sm">No matching products.</p>}
        </div>
        <label className="block text-xs muted">Boss review notes (optional)<textarea className="field mt-1 min-h-20" maxLength={2000} value={notes} disabled={locked} onChange={(event) => setNotes(event.target.value)} placeholder="Add closeout observations, cash float context, or follow-up actions." /></label>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <p className="muted text-[11px]">Sign-off requires both money counts and at least one product count. A signed review is locked; changes remain auditable.</p>
          {!locked && <div className="flex gap-2"><button type="button" className="btn btn-ghost text-xs" disabled={saving} onClick={() => void save(false)}>{saving ? <Loader2 size={14} className="animate-spin" /> : null} Save draft</button><button type="button" className="btn btn-primary text-xs" disabled={saving} onClick={() => void save(true)}><CheckCircle2 size={14} />{saving ? "Saving…" : "Sign off review"}</button></div>}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="card p-5"><h3 className="font-bold">Stock movements · {date}</h3><p className="muted mt-1 text-xs">Operational quantity deltas, not physical counts.</p><div className="mt-3 space-y-2">{data.stock_movement_summary.map((row) => <div key={row.movement_type} className="flex justify-between gap-3 border-b border-line py-2 text-sm"><span>{row.movement_type.replaceAll("_", " ")} · {row.records} records</span><b>{row.net_units > 0 ? `+${row.net_units}` : row.net_units} units</b></div>)}{!data.stock_movement_summary.length && <p className="muted text-sm">No stock movements on this date.</p>}</div></div>
        <div className="card p-5"><h3 className="font-bold">Review audit trail</h3><p className="muted mt-1 text-xs">Draft saves and sign-off are recorded by actor and time.</p><div className="mt-3 space-y-2">{(data.review?.audit || []).map((event) => <div key={event.id} className="flex flex-wrap justify-between gap-2 border-b border-line py-2 text-xs"><span><b>{event.action.replaceAll("_", " ")}</b> · {event.actor?.full_name || "Boss"}</span><span className="muted">{new Date(event.recorded_at).toLocaleString()}</span></div>)}{!data.review?.audit.length && <p className="muted text-sm">No reconciliation has been saved for this day.</p>}</div></div>
      </div>

      <div className="card p-5"><h3 className="font-bold">Payment-method record</h3><div className="mt-3 table-wrap"><table><thead><tr><th>METHOD</th><th>INVOICES</th><th>INVOICE TOTAL</th><th>AMOUNT PAID RECORDED</th></tr></thead><tbody>{data.payment_methods.map((row) => <tr key={row.method}><td>{row.method.replaceAll("_", " ")}</td><td>{row.invoices}</td><td>{money(row.invoice_total)}</td><td>{money(row.amount_paid)}</td></tr>)}{!data.payment_methods.length && <tr><td colSpan={4} className="muted">No completed invoices.</td></tr>}</tbody></table></div></div>
    </>}
  </section>;
}
