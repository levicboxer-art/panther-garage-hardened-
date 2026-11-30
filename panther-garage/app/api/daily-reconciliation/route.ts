import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { dbErrorResponse, invalidBodyResponse, readJson } from "@/lib/api-security";
import { staffInventorySummary } from "@/lib/inventory-summary";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 500;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KIGALI_TZ = "Africa/Kigali";

function isCalendarDate(value: string) {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function dayBoundary(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  const start = new Date(Date.UTC(year, month - 1, day) - 2 * 60 * 60 * 1000);
  return { start: start.toISOString(), end: new Date(start.getTime() + 86_400_000).toISOString() };
}

function todayInKigali() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: KIGALI_TZ, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const part = (kind: string) => parts.find((value) => value.type === kind)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

async function collectPages(build: (from: number, to: number) => any) {
  const all: any[] = [];
  for (let from = 0; from < 50_000; from += PAGE_SIZE) {
    const { data, error } = await build(from, from + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    const page = data || [];
    all.push(...page);
    if (page.length < PAGE_SIZE) return { data: all, error: null };
  }
  return { data: null, error: { message: "This date range exceeds the safe reconciliation row limit." } };
}

async function getBoss() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { supabase, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const { data: profile } = await supabase.from("profiles").select("role,active").eq("id", user.id).single();
  if (!profile?.active || profile.role !== "BOSS") {
    return { supabase, response: NextResponse.json({ error: "Daily reconciliation is available to the BOSS only." }, { status: 403 }) };
  }
  return { supabase, response: null };
}

export async function GET(request: Request) {
  const auth = await getBoss();
  if (auth.response) return auth.response;
  const url = new URL(request.url);
  const date = url.searchParams.get("date") || todayInKigali();
  if (!isCalendarDate(date) || date > todayInKigali()) return NextResponse.json({ error: "Choose a valid business date that is not in the future." }, { status: 400 });
  const { start, end } = dayBoundary(date);
  const now = new Date().toISOString();

  const [salesResult, movementsResult, futureMovementsResult, productsResult, stockResult, reviewResult] = await Promise.all([
    collectPages((from, to) => auth.supabase.from("sales")
      .select("id,invoice_number,status,payment_method,total,amount_paid,balance_due,created_at")
      .gte("created_at", start).lt("created_at", end)
      .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
    collectPages((from, to) => auth.supabase.from("stock_movements")
      .select("id,product_id,movement_type,quantity_delta,reason,created_at")
      .gte("created_at", start).lt("created_at", end)
      .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
    collectPages((from, to) => auth.supabase.from("stock_movements")
      .select("product_id,quantity_delta,created_at")
      .gte("created_at", end).lt("created_at", now)
      .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
    auth.supabase.from("products").select("id,name,sku,active").order("name", { ascending: true }).limit(5000),
    staffInventorySummary(auth.supabase),
    auth.supabase.from("daily_reconciliation_reviews")
      .select("id,business_date,status,cash_counted,mobile_money_counted,cash_variance_explanation,mobile_money_variance_explanation,notes,reviewed_by,reviewed_at,signed_off_at,reviewer:profiles!daily_reconciliation_reviews_reviewed_by_fkey(full_name)")
      .eq("business_date", date).maybeSingle(),
  ]);
  const failed = ([salesResult, movementsResult, futureMovementsResult, productsResult, reviewResult] as any[]).find((result) => result?.error);
  if (failed?.error) return dbErrorResponse(503, failed.error);

  const sales = salesResult.data || [];
  const completed = sales.filter((sale: any) => sale.status === "COMPLETED");
  const voided = sales.filter((sale: any) => sale.status === "VOIDED");
  const n = (value: unknown) => Number(value) || 0;
  const byMethod = new Map<string, { invoices: number; amount_paid: number; invoice_total: number }>();
  for (const sale of completed) {
    const method = String(sale.payment_method || "UNSPECIFIED");
    const row = byMethod.get(method) || { invoices: 0, amount_paid: 0, invoice_total: 0 };
    row.invoices += 1;
    row.amount_paid += n(sale.amount_paid);
    row.invoice_total += n(sale.total);
    byMethod.set(method, row);
  }
  const review = reviewResult.data as any;
  let refunds: any[] = [];
  let countedStock: any[] = [];
  let audit: any[] = [];
  if (review?.id) {
    const [refundResult, countResult, auditResult] = await Promise.all([
      auth.supabase.from("daily_reconciliation_refunds").select("id,payment_method,amount,reference,reason,recorded_by,recorded_at").eq("review_id", review.id).order("recorded_at", { ascending: true }).limit(100),
      auth.supabase.from("daily_reconciliation_stock_counts").select("id,product_id,product_name,sku,expected_quantity,counted_quantity,variance,explanation,counted_by,counted_at").eq("review_id", review.id).order("product_name", { ascending: true }).limit(1000),
      auth.supabase.from("daily_reconciliation_audit").select("id,action,actor_id,recorded_at,actor:profiles!daily_reconciliation_audit_actor_id_fkey(full_name)").eq("review_id", review.id).order("recorded_at", { ascending: false }).limit(25),
    ]);
    const childError = [refundResult, countResult, auditResult].find((result) => result.error);
    if (childError?.error) return dbErrorResponse(503, childError.error);
    refunds = refundResult.data || [];
    countedStock = countResult.data || [];
    audit = auditResult.data || [];
  }

  const refundCash = refunds.filter((row) => row.payment_method === "CASH").reduce((sum, row) => sum + n(row.amount), 0);
  const refundMobile = refunds.filter((row) => row.payment_method === "MOBILE_MONEY").reduce((sum, row) => sum + n(row.amount), 0);
  const paymentRows = [...byMethod.entries()].map(([method, totals]) => ({ method, ...totals }));
  const cashCollected = n(byMethod.get("CASH")?.amount_paid);
  const mobileCollected = n(byMethod.get("MOBILE_MONEY")?.amount_paid);
  const otherUnattributed = n(byMethod.get("CREDIT")?.amount_paid);
  const stockById = new Map((stockResult as any[]).map((row) => [row.product_id, n(row.physical_stock)]));
  const futureMovementByProduct = new Map<string, number>();
  for (const movement of futureMovementsResult.data || []) {
    if (!movement.product_id) continue;
    futureMovementByProduct.set(movement.product_id, (futureMovementByProduct.get(movement.product_id) || 0) + n(movement.quantity_delta));
  }
  const products = (productsResult.data || []) as any[];
  const productById = new Map(products.map((product) => [product.id, product]));
  const bookStock = products.filter((product) => product.active).map((product) => ({
    product_id: product.id,
    name: product.name,
    sku: product.sku,
    expected_quantity: (stockById.get(product.id) || 0) - (futureMovementByProduct.get(product.id) || 0),
  }));
  const movementRows = (movementsResult.data || []).map((movement: any) => ({
    ...movement,
    product_name: movement.product_id ? productById.get(movement.product_id)?.name || "Deleted product" : "Unlinked stock movement",
    sku: movement.product_id ? productById.get(movement.product_id)?.sku || null : null,
  }));
  const movementSummary = Object.values(movementRows.reduce((map: Record<string, any>, row: any) => {
    const key = row.movement_type || "UNKNOWN";
    map[key] ||= { movement_type: key, records: 0, net_units: 0 };
    map[key].records += 1;
    map[key].net_units += n(row.quantity_delta);
    return map;
  }, {})).map((row: any) => ({ ...row, net_units: Number(row.net_units) }));

  return NextResponse.json({
    date,
    timezone: KIGALI_TZ,
    source_note: "Collections are amounts_paid recorded on invoices created on this date. PGMS does not yet keep subsequent customer-payment events; credit-method partial payments are not attributed to a cash/mobile channel.",
    summary: {
      completed_invoice_count: completed.length,
      invoice_total: completed.reduce((sum: number, sale: any) => sum + n(sale.total), 0),
      invoice_recorded_collections: completed.reduce((sum: number, sale: any) => sum + n(sale.amount_paid), 0),
      receivables_created: completed.reduce((sum: number, sale: any) => sum + n(sale.balance_due), 0),
      voided_invoice_count: voided.length,
      cash_collected: cashCollected,
      mobile_money_collected: mobileCollected,
      other_payment_method_collections: paymentRows.filter((row) => !["CASH", "MOBILE_MONEY", "CREDIT"].includes(row.method)).reduce((sum, row) => sum + row.amount_paid, 0),
      credit_method_amount_paid_unattributed: otherUnattributed,
      cash_refunds_declared: refundCash,
      mobile_money_refunds_declared: refundMobile,
      expected_cash_net: cashCollected - refundCash,
      expected_mobile_money_net: mobileCollected - refundMobile,
    },
    payment_methods: paymentRows,
    sales: completed,
    voided_sales: voided,
    stock_movements: movementRows,
    stock_movement_summary: movementSummary,
    book_stock: bookStock,
    review: review ? { ...review, refunds, stock_counts: countedStock, audit } : null,
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const auth = await getBoss();
  if (auth.response) return auth.response;
  let body: any;
  try { body = await readJson(request, 128 * 1024); }
  catch (error) { return invalidBodyResponse(error); }
  if (!isCalendarDate(String(body.business_date || "")) || !Array.isArray(body.refunds) || !Array.isArray(body.stock_counts)) {
    return NextResponse.json({ error: "Choose a date and provide valid refund and stock-count lists." }, { status: 400 });
  }
  const signOff = body.sign_off === true;
  const cashCounted = body.cash_counted === "" || body.cash_counted === undefined ? null : Number(body.cash_counted);
  const mobileCounted = body.mobile_money_counted === "" || body.mobile_money_counted === undefined ? null : Number(body.mobile_money_counted);
  if ((cashCounted !== null && (!Number.isFinite(cashCounted) || cashCounted < 0))
    || (mobileCounted !== null && (!Number.isFinite(mobileCounted) || mobileCounted < 0))) {
    return NextResponse.json({ error: "Counted cash and mobile-money values must be non-negative amounts." }, { status: 400 });
  }
  const { data, error } = await auth.supabase.rpc("save_daily_reconciliation", {
    p_business_date: body.business_date,
    p_cash_counted: cashCounted,
    p_mobile_money_counted: mobileCounted,
    p_cash_variance_explanation: String(body.cash_variance_explanation || ""),
    p_mobile_money_variance_explanation: String(body.mobile_money_variance_explanation || ""),
    p_refunds: body.refunds,
    p_stock_counts: body.stock_counts,
    p_notes: String(body.notes || ""),
    p_sign_off: signOff,
  });
  if (error) return dbErrorResponse(400, error);
  return NextResponse.json({ review_id: data, status: signOff ? "SIGNED_OFF" : "DRAFT" }, { headers: { "Cache-Control": "no-store" } });
}
