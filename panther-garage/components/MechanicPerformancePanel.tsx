"use client";
import { useEffect, useState } from "react";

type MechanicStat = { mechanic_id: string; mechanic_name: string; completed_job_count: number; recorded_labour_fee: number };
const money = (n: number) => new Intl.NumberFormat("en-RW", { style: "currency", currency: "RWF", maximumFractionDigits: 0 }).format(n);
function kigaliToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kigali", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (key: string) => parts.find(x => x.type === key)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
export default function MechanicPerformancePanel() {
  const [period, setPeriod] = useState<"day" | "month">("day");
  const [date, setDate] = useState(kigaliToday);
  const [mechanics, setMechanics] = useState<MechanicStat[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    setLoading(true); setError("");
    const selected = period === "month" ? date.slice(0, 7) : date;
    try {
      const response = await fetch(`/api/repair-mechanic-performance?period=${period}&date=${encodeURIComponent(selected)}`, { cache: "no-store" });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || "Could not load mechanic performance.");
      setMechanics(json.mechanics || []);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load mechanic performance."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [period, date]);
  return <section className="card space-y-4 p-5" aria-label="Mechanic performance">
    <div><div className="tag">WORKSHOP PERFORMANCE</div><h3 className="mt-2 font-bold">Mechanic rankings</h3><p className="muted mt-1 text-xs">Completed repair jobs and recorded workshop job/labor value—not money collected. Only READY or COLLECTED jobs with a completion timestamp are included.</p></div>
    <div className="flex flex-wrap gap-3"><label className="text-xs muted">Period<select className="field mt-1" value={period} onChange={e => setPeriod(e.target.value as "day" | "month")}><option value="day">Daily</option><option value="month">Monthly</option></select></label><label className="text-xs muted">{period === "day" ? "Date (Africa/Kigali)" : "Month"}<input className="field mt-1" type={period === "day" ? "date" : "month"} value={period === "day" ? date : date.slice(0, 7)} onChange={e => setDate(period === "day" ? e.target.value : `${e.target.value}-01`)} /></label></div>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    <div className="table-wrap"><table><thead><tr><th>RANK</th><th>MECHANIC</th><th>COMPLETED REPAIRS</th><th>RECORDED LABOR VALUE</th></tr></thead><tbody>{mechanics.map((m, index) => <tr key={m.mechanic_id}><td>{index + 1}</td><td className="font-semibold">{m.mechanic_name}</td><td>{Number(m.completed_job_count)}</td><td>{money(Number(m.recorded_labour_fee))}</td></tr>)}</tbody></table>{!loading && mechanics.length === 0 && <p className="muted p-4 text-sm">No active designated mechanics.</p>}</div>
    {loading && <p className="muted text-xs">Loading ranking…</p>}
  </section>;
}
