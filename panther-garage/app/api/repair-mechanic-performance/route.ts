import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const validDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("role,active").eq("id", user.id).single();
  if (!profile?.active || profile.role !== "BOSS") return NextResponse.json({ error: "Boss access required." }, { status: 403 });
  const url = new URL(request.url);
  const period = url.searchParams.get("period");
  const rawDate = url.searchParams.get("date");
  if (!rawDate || !["day", "month"].includes(period || "")) return NextResponse.json({ error: "Provide period=day|month and date=YYYY-MM-DD." }, { status: 400 });
  let start = rawDate;
  if (period === "month") {
    if (!/^\d{4}-\d{2}$/.test(rawDate) || !validDate(`${rawDate}-01`)) return NextResponse.json({ error: "Month must use YYYY-MM format." }, { status: 400 });
    start = `${rawDate}-01`;
  } else if (!validDate(rawDate)) {
    return NextResponse.json({ error: "Date must use YYYY-MM-DD format." }, { status: 400 });
  }
  const { data, error } = await supabase.rpc("mechanic_repair_performance", { p_period_type: period, p_period_start: start });
  if (error) return NextResponse.json({ error: "Could not load mechanic performance." }, { status: 503 });
  return NextResponse.json({ period, date: rawDate, timezone: "Africa/Kigali", value_label: "Recorded workshop job/labor value (not money collected)", mechanics: data || [] });
}
