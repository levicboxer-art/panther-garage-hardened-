"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClipboardList, Loader2, RefreshCw } from "lucide-react";

type Profile = { id: string; full_name: string; role: "BOSS" | "EMPLOYEE" };
type ShiftItem = { product_name: string; sku: string | null; quantity: number; item_type: "STOCK" | "USED_NONSTOCK" };
type ShiftSale = {
  id: string;
  invoice_number: string;
  created_at: string;
  total: number;
  amount_paid: number;
  balance_due: number;
  service_performed: boolean;
  service_fee: number;
  mechanic_name: string | null;
  motorcycle_plate: string | null;
  service_description: string | null;
  sale_items: ShiftItem[];
};
type ShiftRepair = {
  id: string;
  job_number: string;
  motorcycle_make: string;
  motorcycle_model: string | null;
  registration_number: string | null;
  reported_issue: string;
  status: string;
  received_at: string;
  completed_at: string | null;
  total_cost: number;
  job_value_not_payment: number;
  customers: { full_name: string; phone: string | null } | null;
  assigned: { full_name: string } | null;
};
type ShiftRepairActivity = {
  id: string;
  old_status: string | null;
  new_status: string;
  note: string | null;
  created_at: string;
  job: ShiftRepair | null;
};
type ShiftSession = {
  id: string;
  employee_id: string;
  employee_name: string;
  started_at: string;
  ended_at: string | null;
  closure_kind?: "EMPLOYEE_SIGN_OUT" | "SUPERVISOR_RECOVERY";
  recovery_audit?: { supervisor_name: string; reason: string; recorded_at: string; action: string } | null;
  sales: ShiftSale[];
  repair_intakes: ShiftRepair[];
  repair_activity: ShiftRepairActivity[];
  totals: {
    invoice_count: number;
    invoiced_total: number;
    collected_total: number;
    outstanding_total: number;
    part_units: number;
    service_invoice_count: number;
    service_fee_total: number;
    repair_intake_count: number;
    repair_job_value_not_payment: number;
    repair_status_update_count: number;
  };
};

const SHIFT_PAGE_SIZE = 50;
const money = (value: number) => new Intl.NumberFormat("en-RW", {
  style: "currency",
  currency: "RWF",
  maximumFractionDigits: 0,
}).format(Number(value) || 0);
const fmtDateTime = (value: string | null) => value
  ? new Intl.DateTimeFormat("en-RW", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
  : "Still active";
const elapsed = (start: string, end: string | null) => {
  const minutes = Math.max(0, Math.floor(((end ? new Date(end).getTime() : Date.now()) - new Date(start).getTime()) / 60_000));
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

export default function StaffShiftsWorkspace({ profile }: { profile: Profile }) {
  const [shifts, setShifts] = useState<ShiftSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [employeeFilter, setEmployeeFilter] = useState("ALL");
  const [selectedShiftId, setSelectedShiftId] = useState("");
  const [hasMoreShifts, setHasMoreShifts] = useState(false);
  const [employeeOptions, setEmployeeOptions] = useState<{ id: string; full_name: string }[]>([]);
  const [recoveryReason, setRecoveryReason] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState("");
  const shiftRowsRef = useRef<ShiftSession[]>([]);
  const nextOffsetRef = useRef(0);
  const requestIdRef = useRef(0);
  const isBoss = profile.role === "BOSS";

  const loadShifts = useCallback(async (append = false, silent = false) => {
    if (!isBoss) {
      setLoading(false);
      return;
    }
    const requestId = ++requestIdRef.current;
    if (silent) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const offset = append ? nextOffsetRef.current : 0;
      const params = new URLSearchParams();
      if (offset) params.set("offset", String(offset));
      if (employeeFilter !== "ALL") params.set("employee_id", employeeFilter);
      const suffix = params.toString();
      const response = await fetch(`/api/employee-shifts${suffix ? `?${suffix}` : ""}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error || "Could not load shift reports.");
      if (requestId !== requestIdRef.current) return;
      const page = (body.shifts || []) as ShiftSession[];
      const combined = append ? [...shiftRowsRef.current, ...page] : page;
      shiftRowsRef.current = combined;
      setShifts(combined);
      setEmployeeOptions((body.employee_options || []) as { id: string; full_name: string }[]);
      setHasMoreShifts(Boolean(body.has_more_shifts));
      nextOffsetRef.current = Number(body.next_offset) || offset + page.length;
      setSelectedShiftId((current) => combined.some((shift) => shift.id === current) ? current : combined[0]?.id || "");
    } catch (loadError) {
      if (requestId === requestIdRef.current) {
        setError(loadError instanceof Error ? loadError.message : "Network error while loading shift reports.");
      }
    } finally {
      if (requestId === requestIdRef.current) {
        if (silent) setRefreshing(false);
        else setLoading(false);
      }
    }
  }, [employeeFilter, isBoss]);

  useEffect(() => {
    void loadShifts();
  }, [loadShifts]);

  useEffect(() => {
    if (!isBoss) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void loadShifts(false, true);
    };
    const timer = window.setInterval(refresh, 10_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [isBoss, loadShifts]);

  const selectedShift = useMemo(
    () => shifts.find((shift) => shift.id === selectedShiftId) || shifts[0] || null,
    [shifts, selectedShiftId],
  );

  async function recoverStaleShift() {
    if (!selectedShift || selectedShift.ended_at || Date.now() - new Date(selectedShift.started_at).getTime() < 12 * 60 * 60 * 1000) return;
    setRecovering(true); setError(""); setRecoveryNotice("");
    try {
      const response = await fetch("/api/employee-shifts", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "recover_stale", shift_id: selectedShift.id, reason: recoveryReason.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not recover the stale shift.");
      setRecoveryReason("");
      setRecoveryNotice("Shift closed at the supervisor recovery time. The employee's actual departure time remains unverified.");
      await loadShifts();
    } catch (recoveryError) {
      setError(recoveryError instanceof Error ? recoveryError.message : "Could not recover the stale shift.");
    } finally { setRecovering(false); }
  }

  if (!isBoss) {
    return <section className="card p-5" role="alert">Shift reports are available to the BOSS only.</section>;
  }

  return (
    <section className="space-y-4">
      <div className="card p-5 md:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-lime/10 text-lime">
            <ClipboardList className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-bold leading-tight">Shift reports</h2>
            <p className="muted text-sm">Automatically captured login-to-sign-out sessions with each employee’s completed invoices, RWF sales total, collections, and outstanding balances.</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {employeeOptions.length > 0 && <select aria-label="Filter reports by employee" className="field !w-auto" value={employeeFilter} onChange={(event) => setEmployeeFilter(event.target.value)}>
              <option value="ALL">All employees</option>
              {employeeOptions.map((employee) => <option key={employee.id} value={employee.id}>{employee.full_name}</option>)}
            </select>}
            <button type="button" onClick={() => void loadShifts()} className="btn btn-ghost" disabled={loading || refreshing}>
              {loading || refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Refresh
            </button>
          </div>
        </div>
        <p className="muted mt-3 text-xs">Completed shifts appear here as submitted reports. This panel refreshes automatically every 10 seconds while open.</p>
      </div>

      {error && <div className="card border-red-300/30 p-4 text-sm text-red-200" role="alert">{error}</div>}

      <section className="card space-y-4 p-5 md:p-6">
        <div>
          <h3 className="font-bold">Employee work shifts</h3>
          <p className="muted mt-1 text-sm">Start time is recorded when an employee enters the dashboard; sign-out submits the session and linked sales to this Boss-only report.</p>
        </div>

        {loading ? <p className="muted py-5 text-center"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading employee shifts…</p> : !shifts.length ? (
          <p className="muted py-5 text-center">No tracked shifts yet. Older sales without a linked shift are not assigned to invented sessions.</p>
        ) : <>
          <div className="table-wrap">
            <table>
              <thead><tr>
                <th>EMPLOYEE</th><th>LOGIN TIME</th><th>CLOSURE TIME</th><th>DURATION</th><th>CLOSURE TYPE / STATUS</th>
                <th>INVOICES</th><th>PART UNITS</th><th>TOTAL INVOICED</th><th>COLLECTED</th><th>OUTSTANDING</th>
                <th>REPAIR INTAKES</th><th>REPAIR STATUS UPDATES</th><th>JOB VALUE (NOT PAYMENT)</th>
              </tr></thead>
              <tbody>{shifts.map((shift) => <tr
                key={shift.id}
                onClick={() => setSelectedShiftId(shift.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setSelectedShiftId(shift.id);
                  }
                }}
                tabIndex={0}
                aria-selected={selectedShift?.id === shift.id}
                className={`cursor-pointer ${selectedShift?.id === shift.id ? "!bg-lime/5" : ""}`}
              >
                <td className="font-semibold">{shift.employee_name}</td>
                <td className="whitespace-nowrap">{fmtDateTime(shift.started_at)}</td>
                <td className="whitespace-nowrap">{fmtDateTime(shift.ended_at)}</td>
                <td>{elapsed(shift.started_at, shift.ended_at)}</td>
                <td><span className={`badge ${shift.ended_at ? "" : "badge-red"}`}>{shift.ended_at ? shift.closure_kind === "SUPERVISOR_RECOVERY" ? "SUPERVISOR RECOVERY" : "EMPLOYEE SIGN-OUT" : Date.now() - new Date(shift.started_at).getTime() >= 12 * 60 * 60 * 1000 ? "STALE · REVIEW" : "ACTIVE"}</span></td>
                <td>{shift.totals.invoice_count}</td><td>{shift.totals.part_units}</td>
                <td>{money(shift.totals.invoiced_total)}</td><td className="lime">{money(shift.totals.collected_total)}</td>
                <td>{money(shift.totals.outstanding_total)}</td><td>{shift.totals.repair_intake_count}</td>
                <td>{shift.totals.repair_status_update_count}</td><td>{money(shift.totals.repair_job_value_not_payment)}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {hasMoreShifts && <div className="flex justify-center">
            <button type="button" onClick={() => void loadShifts(true)} disabled={loading} className="btn btn-ghost text-xs">
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Load older shifts
            </button>
          </div>}

          {selectedShift && <div className="space-y-5 rounded-xl border border-line p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h4 className="font-bold">Shift report · {selectedShift.employee_name}</h4>
                <p className="muted mt-1 text-xs">Login {fmtDateTime(selectedShift.started_at)} · Sign-out {fmtDateTime(selectedShift.ended_at)} · Duration {elapsed(selectedShift.started_at, selectedShift.ended_at)}</p>
              </div>
              <span className={`badge ${selectedShift.ended_at ? "" : "badge-red"}`}>{selectedShift.ended_at ? selectedShift.closure_kind === "SUPERVISOR_RECOVERY" ? "SUPERVISOR RECOVERY" : "EMPLOYEE SIGN-OUT" : "ACTIVE"}</span>
            </div>

            {selectedShift.recovery_audit && <div className="rounded-lg border border-amber-300/30 bg-amber-300/5 p-3 text-xs">
              <b className="text-amber-200">Supervisor recovery audit</b>
              <p className="mt-1">Closed by {selectedShift.recovery_audit.supervisor_name} at {fmtDateTime(selectedShift.recovery_audit.recorded_at)}. This is the recovery time, not a verified employee departure time.</p>
              <p className="mt-1"><span className="muted">Reason:</span> {selectedShift.recovery_audit.reason}</p>
            </div>}

            {!selectedShift.ended_at && Date.now() - new Date(selectedShift.started_at).getTime() >= 12 * 60 * 60 * 1000 && <div className="rounded-lg border border-amber-300/30 bg-amber-300/5 p-4">
              <h5 className="text-sm font-semibold text-amber-100">Review stale open shift</h5>
              <p className="mt-1 text-xs muted">Open for 12 hours or more. Recovery records the current time as the supervisor closure time, preserves the original start time, and does not claim when the employee actually left. The employee receives no fabricated sign-out time.</p>
              <label className="mt-3 block text-xs muted">Required reason (10–1000 characters)<textarea className="field mt-1 min-h-20" minLength={10} maxLength={1000} value={recoveryReason} onChange={(event) => setRecoveryReason(event.target.value)} placeholder="e.g. Confirmed connectivity outage; employee's departure time could not be verified." /></label>
              <button type="button" disabled={recovering || recoveryReason.trim().length < 10} onClick={() => void recoverStaleShift()} className="btn btn-ghost mt-3 border-amber-300/30 text-xs">{recovering ? <Loader2 size={14} className="animate-spin" /> : null} Record audited supervisor recovery</button>
            </div>}
            {recoveryNotice && <p className="text-xs lime" role="status">{recoveryNotice}</p>}

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-lg border border-white/[.08] p-3"><span className="tag">Completed invoices</span><p className="mt-1 text-lg font-bold">{selectedShift.totals.invoice_count}</p></div>
              <div className="rounded-lg border border-white/[.08] p-3"><span className="tag">Total invoiced sales</span><p className="mt-1 text-lg font-bold lime">{money(selectedShift.totals.invoiced_total)}</p></div>
              <div className="rounded-lg border border-white/[.08] p-3"><span className="tag">Collected</span><p className="mt-1 text-lg font-bold">{money(selectedShift.totals.collected_total)}</p></div>
              <div className="rounded-lg border border-white/[.08] p-3"><span className="tag">Outstanding</span><p className="mt-1 text-lg font-bold">{money(selectedShift.totals.outstanding_total)}</p></div>
            </div>

            <div>
              <h5 className="text-sm font-semibold">Completed sales during this login session</h5>
              {!selectedShift.sales.length ? <p className="muted mt-2 text-xs">No completed invoices were recorded during this shift.</p> : <div className="mt-2 space-y-2">
                {selectedShift.sales.map((sale) => <article key={sale.id} className="rounded-lg border border-white/[.08] p-3 text-xs">
                  <div className="flex flex-wrap justify-between gap-2"><b>{sale.invoice_number}</b><span className="muted">{fmtDateTime(sale.created_at)}</span></div>
                  <div className="mt-2 grid gap-1 sm:grid-cols-3"><span>Invoiced: <b>{money(sale.total)}</b></span><span>Collected: <b className="lime">{money(sale.amount_paid)}</b></span><span>Outstanding: <b>{money(sale.balance_due)}</b></span></div>
                  <div className="muted mt-2">{sale.sale_items.length ? sale.sale_items.map((item, index) => <span key={`${item.sku || item.product_name}-${index}`} className="mr-3">{item.product_name} × {item.quantity}{item.item_type === "USED_NONSTOCK" ? " · used/non-stock" : ""}</span>) : "No line items"}</div>
                  {sale.service_performed && <div className="mt-2 border-t border-white/[.08] pt-2">Service included · Fee {money(sale.service_fee)} · Mechanic {sale.mechanic_name || "—"} · Plate {sale.motorcycle_plate || "—"}{sale.service_description ? ` · ${sale.service_description}` : ""}</div>}
                </article>)}
              </div>}
            </div>

            <div>
              <h5 className="text-sm font-semibold">Repair intakes received during this shift</h5>
              <p className="muted mt-1 text-[11px]">A repair job value is not a payment or collection record.</p>
              {!selectedShift.repair_intakes.length ? <p className="muted mt-2 text-xs">No repair intakes were recorded during this shift.</p> : <div className="table-wrap mt-2">
                <table><thead><tr><th>RECEIVED</th><th>COMPLETED</th><th>CUSTOMER</th><th>PLATE</th><th>MOTORCYCLE</th><th>ISSUE</th><th>MECHANIC</th><th>STATUS</th><th>JOB VALUE (NOT PAYMENT)</th></tr></thead>
                  <tbody>{selectedShift.repair_intakes.map((job) => <tr key={job.id}>
                    <td className="whitespace-nowrap">{fmtDateTime(job.received_at)}</td><td className="whitespace-nowrap">{fmtDateTime(job.completed_at)}</td><td>{job.customers?.full_name || "Walk-in"}</td>
                    <td>{job.registration_number || "—"}</td><td>{[job.motorcycle_make, job.motorcycle_model].filter(Boolean).join(" ")}</td>
                    <td>{job.reported_issue}</td><td>{job.assigned?.full_name || "Not assigned"}</td><td>{job.status}</td>
                    <td>{money(job.job_value_not_payment)}</td>
                  </tr>)}</tbody>
                </table>
              </div>}
            </div>

            <div>
              <h5 className="text-sm font-semibold">Repair work and status changes during this shift</h5>
              <p className="muted mt-1 text-[11px]">Job value is shown separately and is not treated as payment.</p>
              {!selectedShift.repair_activity.length ? <p className="muted mt-2 text-xs">No repair status updates were recorded during this shift.</p> : <div className="mt-2 space-y-2">
                {selectedShift.repair_activity.map((event) => <article key={event.id} className="rounded-lg border border-white/[.08] p-3 text-xs">
                  <div className="flex flex-wrap justify-between gap-2"><b>{event.job?.job_number || "Repair job"} · {event.job?.registration_number || "No plate recorded"}</b><span className="muted">{fmtDateTime(event.created_at)}</span></div>
                  {event.job && <div className="muted mt-2">{[event.job.motorcycle_make, event.job.motorcycle_model].filter(Boolean).join(" ")} · {event.job.customers?.full_name || "Walk-in"} · Mechanic {event.job.assigned?.full_name || "Not assigned"} · Job value (not payment): {money(event.job.job_value_not_payment)}</div>}
                  {event.job?.reported_issue && <div className="mt-1">Reported issue: {event.job.reported_issue}</div>}
                  <div className="mt-1 font-semibold">{event.old_status || "New"} → {event.new_status}</div>
                  {event.note && <div className="muted mt-1">Note: {event.note}</div>}
                </article>)}
              </div>}
            </div>
          </div>}
        </>}
      </section>
    </section>
  );
}
