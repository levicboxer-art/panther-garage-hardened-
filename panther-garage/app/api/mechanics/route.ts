import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("active").eq("id", user.id).single();
  if (!profile?.active) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { data, error } = await supabase.rpc("list_active_mechanics");
  if (error) return NextResponse.json({ error: "Could not load active mechanics." }, { status: 503 });
  return NextResponse.json({ mechanics: data || [] });
}
