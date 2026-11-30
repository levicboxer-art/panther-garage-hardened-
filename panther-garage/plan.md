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

## Design

Reuse the existing Panther Legacy Garage charcoal-and-lime workshop dashboard visual language: compact cards, clear labels, restrained accents, accessible inline validation, visible status badges, and direct action wording. Keep the new review and recovery surfaces operational rather than decorative. Separate cash/stock variances from sales-price premiums, and visually distinguish recorded data from user-entered closeout counts.