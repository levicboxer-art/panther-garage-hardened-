import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { dbErrorResponse, invalidBodyResponse, readJson } from "@/lib/api-security";

export const dynamic = "force-dynamic";
const METHODS = ["CASH", "MOBILE_MONEY", "BANK_TRANSFER", "CARD"] as const;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EXPENSE_CURSOR_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function validateFields(body: any) {
  const amount = Number(body.amount);
  const category = typeof body.category === "string" ? body.category.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const reference = body.reference == null ? "" : String(body.reference).trim();
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000 || !/^\d+(\.\d{1,2})?$/.test(String(body.amount))) return { error: "Amount must be a positive RWF amount with at most two decimal places." };
  if (!category || category.length > 100 || !description || description.length > 1000) return { error: "Category (1–100 characters) and description/comments (1–1000 characters) are required." };
  if (!validDate(body.expense_date)) return { error: "Enter a valid expense date." };
  if (!METHODS.includes(body.payment_method)) return { error: "Choose a valid payment method." };
  if (reference.length > 200) return { error: "Reference must be 200 characters or fewer." };
  return { fields: { amount, category, description, expense_date: body.expense_date, payment_method: body.payment_method, reference: reference || null } };
}
async function session() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { supabase, user: null, profile: null, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const { data: profile } = await supabase.from("profiles").select("id,role,active,full_name").eq("id", user.id).maybeSingle();
  if (!profile?.active || !["BOSS", "EMPLOYEE"].includes(profile.role)) return { supabase, user: null, profile: null, response: NextResponse.json({ error: "Active staff access required." }, { status: 403 }) };
  return { supabase, user, profile, response: null };
}

export async function GET(request: Request) {
  const auth = await session();
  if (auth.response) return auth.response;
  const cursorValue = new URL(request.url).searchParams.get("cursor");
  const pageSize = 50;
  let cursor: { created_at: string; id: string } | null = null;
  if (cursorValue) {
    try {
      if (cursorValue.length > 1024) throw new Error("Invalid cursor");
      const parsed = JSON.parse(Buffer.from(cursorValue, "base64url").toString("utf8"));
      if (typeof parsed.created_at !== "string" || !EXPENSE_CURSOR_TIME_RE.test(parsed.created_at) || !Number.isFinite(Date.parse(parsed.created_at)) || typeof parsed.id !== "string" || !UUID_RE.test(parsed.id)) throw new Error("Invalid cursor");
      cursor = { created_at: parsed.created_at, id: parsed.id };
    } catch {
      return NextResponse.json({ error: "Choose a valid expense page cursor." }, { status: 400 });
    }
  }
  const columns = "id,category,description,amount,expense_date,payment_method,reference,status,recorded_by,approved_by,approved_at,created_at";
  const afterCursor = (query: any) => cursor
    ? query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`)
    : query;
  let result: any;
  if (auth.profile!.role === "BOSS") {
    const query = auth.supabase.from("garage_expenses").select(`${columns},recorder:profiles!garage_expenses_recorded_by_fkey(full_name)`).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(pageSize + 1);
    result = await afterCursor(query);
  } else {
    // The only service-role query in this route: role checked above, and restricted to this caller's own rows.
    try {
      const query = createAdminClient().from("garage_expenses").select(columns).eq("recorded_by", auth.user!.id).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(pageSize + 1);
      result = await afterCursor(query);
    } catch { return dbErrorResponse(503); }
  }
  if (result.error) return dbErrorResponse(503, result.error);
  const rows = result.data || [];
  const expenses = rows.slice(0, pageSize);
  const hasMore = rows.length > pageSize;
  const last = expenses[expenses.length - 1];
  const nextCursor = hasMore && last ? Buffer.from(JSON.stringify({ created_at: last.created_at, id: last.id })).toString("base64url") : null;
  return NextResponse.json({ expenses, has_more: hasMore, next_cursor: nextCursor, page_size: pageSize }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const auth = await session();
  if (auth.response) return auth.response;
  let body: any;
  try { body = await readJson(request, 16 * 1024); } catch (error) { return invalidBodyResponse(error); }
  const validated = validateFields(body);
  if (validated.error) return NextResponse.json({ error: validated.error }, { status: 400 });
  const isBoss = auth.profile!.role === "BOSS";
  // created_at is intentionally omitted; it is always set by the database server.
  const { data, error } = await auth.supabase.from("garage_expenses").insert({
    ...validated.fields,
    status: isBoss ? "APPROVED" : "PENDING",
    recorded_by: auth.user!.id,
    approved_by: isBoss ? auth.user!.id : null,
    approved_at: isBoss ? new Date().toISOString() : null,
  }).select("id,status,created_at").single();
  if (error) return dbErrorResponse(400, error);
  return NextResponse.json({ expense: data, message: "Expense submitted." }, { status: 201 });
}

export async function PATCH(request: Request) {
  const auth = await session();
  if (auth.response) return auth.response;
  let body: any;
  try { body = await readJson(request, 16 * 1024); } catch (error) { return invalidBodyResponse(error); }
  if (auth.profile!.role !== "BOSS") return NextResponse.json({ error: "Only BOSS can review or edit expenses." }, { status: 403 });
  if (body.action === "review") {
    if (typeof body.expense_id !== "string" || typeof body.approve !== "boolean") return NextResponse.json({ error: "A valid expense and approve/reject decision are required." }, { status: 400 });
    const { error } = await auth.supabase.rpc("review_expense", { p_expense_id: body.expense_id, p_approve: body.approve });
    if (error) return dbErrorResponse(400, error);
    return NextResponse.json({ message: "Expense reviewed." });
  }
  if (body.action !== "edit" || typeof body.expense_id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.expense_id)) {
    return NextResponse.json({ error: "Choose an expense and a supported action." }, { status: 400 });
  }
  // Reject workflow/metadata changes, even if a client attempts to smuggle them into an edit.
  const allowed = new Set(["action", "expense_id", "amount", "expense_date", "category", "description", "payment_method", "reference"]);
  if (Object.keys(body).some((key) => !allowed.has(key))) return NextResponse.json({ error: "Only expense details may be edited." }, { status: 400 });
  const validated = validateFields(body);
  if (validated.error) return NextResponse.json({ error: validated.error }, { status: 400 });
  const { fields } = validated;
  const { error } = await auth.supabase.rpc("edit_garage_expense", {
    p_expense_id: body.expense_id,
    p_amount: fields!.amount,
    p_expense_date: fields!.expense_date,
    p_category: fields!.category,
    p_description: fields!.description,
    p_payment_method: fields!.payment_method,
    p_reference: fields!.reference,
  });
  if (error) return dbErrorResponse(400, error);
  return NextResponse.json({ message: "Expense updated and edit history recorded." });
}
