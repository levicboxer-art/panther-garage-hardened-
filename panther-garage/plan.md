# Daily reconciliation, shift recovery, and above-list pricing plan

## Product behavior

1. **Daily reconciliation (Boss-only).** Add a date-based review alongside Business Reports. Show completed invoice totals, invoice-recorded collection amounts grouped by payment method, invoice balances created that day, separately identified voided invoices, reconciliation-declared cash/mobile refunds, dated stock movements, and a product-level physical-count register. Persist draft and signed-off reviews. Compare declared cash and mobile-money counts to recorded invoice collections net of declared refunds. Compare each entered physical count to book stock at the selected day's close. Require a nonblank explanation for every nonzero cash, mobile-money, or item-count variance. Require cash/mobile values and at least one item count before sign-off. Keep review saves and sign-off in an append-only audit trail. Do not claim that recorded invoice payments prove cash actually received, that refund entries post a refund, or that a count adjusts stock; clearly disclose that PGMS currently lacks subsequent-payment and refund/return transaction workflows.
2. **Audited stale-shift recovery.** Flag open employee shifts older than 12 hours for Boss review. A Boss may close only a still-open stale shift with a required reason through a role-checked transactional database function. Preserve `started_at`; record the supervisor actor, database close time, closure kind, reason and before/after snapshot in append-only audit history. Label the resulting time as a supervisor recovery/recorded close, not the employee's verified departure. If an employee's normal shift-end request fails, present an explicit retry or local sign-out-with-shift-left-open choice; never invent or silently change attendance times.
3. **Per-item above-list price premium.** Permit each stocked line on an invoice to have an actual unit selling price at or above that product's current listed price; preserve the existing no-below-list guard and discount controls. In the sale transaction, snapshot catalog unit price, actual unit price, quantity and cost. Show list price, sold price and the total positive amount above list for that line on invoice detail and Boss reports/insights. Calculate premium as `(actual unit price - catalog unit price) × quantity`; do not call it profit. Keep gross profit based on actual discounted revenue less known FIFO/recorded cost, and leave legacy rows without a fabricated historical catalog-price snapshot.

## Implementation and architecture

- Reuse the existing Next.js App Router, server-side Supabase client, authenticated API routes, PostgreSQL RLS and `SECURITY DEFINER` RPC pattern. Boss-only operations are checked in both route and database function.
- Add an additive Supabase migration for immutable sale-line catalog-price snapshots; daily review, refunds-declared, stock-count and audit tables; stale-shift closure metadata/audit; and guarded RPCs. Preserve existing sales, inventory, shift and notification history.
- Add a focused `DailyReconciliationWorkspace` to the Boss-only Reports view and an API route that recomputes source figures from persisted sales, stock movements, inventory batches and product records. Save through a database RPC, recording review versions in append-only audit history.
- Extend the employee-shift API and `StaffShiftsWorkspace` with stale-shift action/audit labels. Update `DashboardClient` sign-out handling to offer a truthful escape hatch after a failed end-shift request.
- Update the POS cart for per-line stock-price edits; extend sale RPC/API and `sale_items` with the catalog snapshot; surface the premium in Recent Invoices and Boss analytics/business-report outputs and exports.

## Project structure

- `app/api/daily-reconciliation/route.ts`: Boss-only daily figures and draft/sign-off endpoint.
- `app/api/employee-shifts/route.ts`, `components/StaffShiftsWorkspace.tsx`, `components/DashboardClient.tsx`: shift recovery, audit presentation and sign-out fallback.
- `app/api/sales/route.ts`, `components/SalesWorkspace.tsx`, `components/RecentInvoicesWorkspace.tsx`: line pricing and invoice presentation.
- `lib/bi-analytics.ts`, `lib/business-report.ts`, report UI/export modules: explicit above-list summary and item detail.
- `supabase/migrations/` and `supabase/schema.sql`: additive production migration and consolidated schema mirror.

## Approved follow-on scope (2026-11-30)

### Product behavior

1. **Garage expenses and monthly net profit.** Provide a dedicated expense workspace accessible to staff and Boss without exposing supplier/purchasing records. Expense entries include amount, incurred date, category, description/comments, and a system-recorded timestamp. Staff can submit entries but cannot edit them; only Boss can edit, and each edit is recorded with before/after values and actor/time. Keep the existing Boss approval flow: employee submissions remain pending until reviewed, and only approved expenses enter profit totals; pending/rejected amounts must be visibly distinguished. Compute the monthly result as cost-based gross profit less approved operating expenses; show above-list premiums separately and never add them to gross profit as a second profit component. Preserve the report's existing incomplete-cost guard and clarify that supplier inventory purchases are not operating expenses and workshop job values are not payment receipts.
2. **Strict safe product deletion.** An active Boss may physically delete a product only when no row in any FK-referencing table points to it. The database function must not null historical product links, delete inventory batches, or cascade away records. If any invoice/repair/purchase/stock-movement/import/reconciliation or other history exists, reject the delete with a stable, useful explanation and preserve every record. Map the expected block to a clear conflict response in the API/UI.
3. **Unified Sales and workshop operations.** Keep checkout and repair-job intake/status tracking within the Sales workspace using a clear, compact selection between point-of-sale and workshop work; preserve the current invoice, customer, motorcycle, issue, parts, labor-fee, stock deduction, status, and history behavior. The optional checkout service remains distinct from a repair intake; do not fabricate a repair-job payment or link unrelated invoice/job records.
4. **Boss-managed mechanics and performance.** Allow the Boss to designate active employee accounts as mechanics in the Boss-only employee list. Staff can select only active designated mechanics for new repair jobs and optional invoice service. Show daily and monthly mechanic rankings using completed repair-job count and recorded labor fees, assigning jobs to their recorded completion date. Label labor fees as job values/earned charges rather than payments collected; retain historic job assignments and exclude cancelled or incomplete jobs.

### Implementation and architecture

- Reuse `garage_expenses` and its approval process. Add a role-safe expense endpoint/workspace: Boss sees the full register; staff only sees their own submissions. Use the existing database-generated `created_at` as the recorded timestamp, add a Boss-only audited edit RPC, and keep status/reviewer fields outside the edit payload.
- Update the authoritative business-report calculation, KPI cards and PDF/Excel/CSV details to expose the approved-expense sum and explicit net-profit formula. Include both expense date and recorded date in transaction detail. Keep `total_above_list_premiums` informational and separate.
- Replace the current force-delete RPC with a catalog-driven complete foreign-key reference scan that blocks on any reference and safely handles composite FKs. Keep the row lock, Boss check and authenticated-only grant. Do not attempt to clean or unlink child rows.
- Add an `is_mechanic` designation to profiles; constrain new repair assignments to active designated mechanics at both API and database layers; expose mechanic options to staff. Add a Boss-only security-definer aggregate for daily/monthly completion counts and labor fee totals in the Africa/Kigali business timezone.
- Keep the existing visual style and arrange forms and registers as distinct, responsive operational sections. Make pending approval, recorded-vs-expense date, net profit formula, and non-payment workshop values explicit in the interface.

### Project structure additions/updates

- `app/api/expenses/route.ts`, `components/ExpensesWorkspace.tsx`: role-safe expense entry, staff-owned submission view and Boss register/edit controls.
- `app/api/mechanics/route.ts`, `app/api/repair-mechanic-performance/route.ts`: active mechanic options and Boss-protected daily/monthly ranking query.
- `components/DashboardClient.tsx`, `components/SalesWorkspace.tsx`, `components/WorkshopWorkspace.tsx`, `lib/rbac.ts`, `app/api/employees/route.ts`: expense navigation, combined Sales/workshop surfaces, mechanic designation and assignment.
- `lib/business-report.ts`, `components/ReportsWorkspace.tsx`, report export/workbook modules: approved-expense-based net profit, disclosed formulas and recorded-time detail.
- New additive Supabase migration and `supabase/schema.sql` mirror: mechanic designation/assignment validation, protected product-delete RPC, audited expense edits and mechanic aggregate RPC.

## Design

Reuse the existing Panther Legacy Garage charcoal-and-lime workshop dashboard visual language: compact cards, clear labels, restrained accents, accessible inline validation, visible status badges, and direct action wording. Keep the new review and recovery surfaces operational rather than decorative. Separate cash/stock variances from sales-price premiums, and visually distinguish recorded data from user-entered closeout counts.
