import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { dbErrorResponse, rateLimit, rateLimitedResponse, requestKey } from "@/lib/api-security";

export const dynamic = "force-dynamic";
const TABLE = "shift_reports";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type BossSession =
  | { supabase: Awaited<ReturnType<typeof createClient>>; userId: string; response: null }
  | { supabase: null; userId: null; response: NextResponse };

async function activeBoss(request: Request, action: string): Promise<BossSession> {
  const limit = rateLimit(requestKey(request, action), 60);
  if (!limit.allowed) return { supabase: null, userId: null, response: rateLimitedResponse(limit.retryAfter) };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { supabase: null, userId: null, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };

  const { data: profile, error } = await supabase.from("profiles")
    .select("role,active")
    .eq("id", user.id)
    .single();
  if (error || !profile?.active) {
    return { supabase: null, userId: null, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  if (profile.role !== "BOSS") {
    return { supabase: null, userId: null, response: NextResponse.json({ error: "Shift reports are available to the BOSS only." }, { status: 403 }) };
  }
  return { supabase, userId: user.id, response: null };
}

export async function GET(request: Request) {
  const session = await activeBoss(request, "shift-reports-read");
  if (session.response) return session.response;

  const employeeId = new URL(request.url).searchParams.get("employee_id");
  if (employeeId && !UUID_PATTERN.test(employeeId)) {
    return NextResponse.json({ error: "Invalid employee filter." }, { status: 400 });
  }

  let query = session.supabase
    .from(TABLE)
    .select("id,employee_id,employee_name,report_date,opening_stock,closing_stock,comments,recommendations,challenges,solution,created_at,updated_at")
    .order("report_date", { ascending: false })
    .limit(400);
  if (employeeId) query = query.eq("employee_id", employeeId);

  const { data, error } = await query;
  if (error) return dbErrorResponse();
  return NextResponse.json({ reports: data || [], role: "BOSS" });
}

export async function POST(request: Request) {
  const session = await activeBoss(request, "shift-reports-write");
  if (session.response) return session.response;
  return NextResponse.json({
    error: "Manual shift reports are retired. Employee reports are generated automatically when a shift is ended.",
  }, { status: 410 });
}
