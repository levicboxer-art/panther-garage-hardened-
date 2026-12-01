"use client";
import { useEffect, useState } from "react";

type Employee = { id: string; full_name: string; active: boolean; is_mechanic: boolean };

export default function MechanicRoster() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function load() {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/employees", { cache: "no-store" });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || "Could not load employees.");
      setEmployees(json.employees || []);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load employees."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  async function toggle(employee: Employee) {
    setBusy(employee.id); setError(""); setNotice("");
    try {
      const response = await fetch("/api/employees", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: employee.id, is_mechanic: !employee.is_mechanic }) });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || "Could not update mechanic designation.");
      setNotice(`${employee.full_name} ${employee.is_mechanic ? "removed from" : "designated as"} mechanics.`);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update mechanic designation."); }
    finally { setBusy(""); }
  }
  return <section className="card space-y-4 p-5" aria-label="Mechanic roster">
    <div><div className="tag">WORKSHOP SETTINGS</div><h3 className="mt-2 font-bold">Mechanic roster</h3><p className="muted mt-1 text-xs">Only active designated employees can be assigned to new repair jobs or selected for invoice services. Existing assignments and history are preserved.</p></div>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}{notice && <p role="status" className="text-sm text-lime">{notice}</p>}
    <div className="table-wrap"><table><thead><tr><th>EMPLOYEE</th><th>ACCOUNT</th><th>MECHANIC</th><th></th></tr></thead><tbody>{employees.map(employee => <tr key={employee.id}><td className="font-semibold">{employee.full_name}</td><td>{employee.active ? "Active" : "Inactive"}</td><td>{employee.is_mechanic ? "Designated" : "—"}</td><td><button type="button" disabled={busy === employee.id || !employee.active} onClick={() => void toggle(employee)} className="btn btn-ghost text-xs">{busy === employee.id ? "Saving…" : employee.is_mechanic ? "Remove designation" : "Designate mechanic"}</button></td></tr>)}</tbody></table>{!loading && employees.length === 0 && <p className="muted p-4 text-sm">No employee profiles found.</p>}</div>
    {loading && <p className="muted text-xs">Loading employee roster…</p>}
  </section>;
}
