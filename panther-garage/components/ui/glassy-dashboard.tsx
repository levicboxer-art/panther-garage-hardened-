"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useGSAP } from "@gsap/react";
import { gsap } from "gsap";
import {
  ArrowRight,
  Boxes,
  CircleDollarSign,
  Clock3,
  PackageCheck,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
  TriangleAlert,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import "@fontsource-variable/manrope";
import styles from "./glassy-dashboard.module.css";

type Role = "BOSS" | "EMPLOYEE";
type Theme = "dark" | "light";

type Product = {
  id: string;
  name: string;
  sku: string;
  stock: number;
  minimum_stock: number;
  active: boolean;
};

type ReportSummary = {
  period: { from: string; to: string };
  daily_activity: { date: string; day: string; sales: number; repairs: number }[];
  operations: {
    sales_count: number;
    repairs_received: number;
    repairs_open: number;
    repairs_completed: number;
  };
  inventory: {
    active_products: number;
    units_on_hand: number;
    low_stock: number;
  };
  finance: {
    revenue: number;
    collected: number;
    customer_balance: number;
    approved_expenses: number;
    pending_expenses: number;
    supplier_invoice_outstanding: number;
  } | null;
};

type MonthlyBusinessFinance = {
  gross_profit: number | null;
  operating_expenses: number;
  pending_operating_expenses: number;
  net_profit: number | null;
  result_status: string;
};

type ExpenseActivity = {
  id: string;
  category: string;
  description: string;
  amount: number;
  expense_date: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  created_at: string;
};

type Props = {
  role: Role;
  theme: Theme;
  products: Product[];
  unreadSaleAlerts: number;
  onNavigate: (tab: string) => void;
  onRefreshProducts: () => Promise<unknown>;
};

type Metric = {
  label: string;
  value: string;
  detail: string;
  icon: LucideIcon;
  tone?: "lime" | "amber" | "blue";
};

const money = (value: number) =>
  new Intl.NumberFormat("en-RW", {
    style: "currency",
    currency: "RWF",
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);

function dateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function kigaliDateKey() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Africa/Kigali",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((value) => value.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function displayDate(value: string) {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-RW", { day: "numeric", month: "short" }).format(date);
}

function displayTimestamp(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-RW", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Kigali" }).format(date);
}

export default function GlassyDashboard({
  role,
  theme,
  products,
  unreadSaleAlerts,
  onNavigate,
  onRefreshProducts,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [monthlyFinance, setMonthlyFinance] = useState<MonthlyBusinessFinance | null>(null);
  const [monthlyFinanceLoading, setMonthlyFinanceLoading] = useState(false);
  const [monthlyFinanceError, setMonthlyFinanceError] = useState("");
  const [recentExpenses, setRecentExpenses] = useState<ExpenseActivity[]>([]);
  const [recentExpensesLoading, setRecentExpensesLoading] = useState(false);
  const [recentExpensesError, setRecentExpensesError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadReport = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    setMonthlyFinance(null);
    setMonthlyFinanceError("");
    setMonthlyFinanceLoading(role === "BOSS");
    setRecentExpenses([]);
    setRecentExpensesError("");
    setRecentExpensesLoading(role === "BOSS");

    const today = new Date();
    const from = new Date(today);
    from.setDate(from.getDate() - 29);
    const kigaliToday = kigaliDateKey();
    const monthFrom = `${kigaliToday.slice(0, 7)}-01`;

    try {
      const [response, monthlyResponse, expensesResponse] = await Promise.all([
        fetch(`/api/reports?from=${dateKey(from)}&to=${dateKey(today)}`, { cache: "no-store" }).catch(() => null),
        role === "BOSS"
          ? fetch(`/api/business-reports?from=${monthFrom}&to=${kigaliToday}&category=financial`, { cache: "no-store" }).catch(() => null)
          : Promise.resolve(null),
        role === "BOSS"
          ? fetch("/api/expenses", { cache: "no-store" }).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (role === "BOSS") {
        const monthlyBody = monthlyResponse ? await monthlyResponse.json().catch(() => ({})) : {};
        if (monthlyResponse?.ok && monthlyBody.financial && typeof monthlyBody.financial === "object") {
          if (id === requestId.current) setMonthlyFinance(monthlyBody.financial as MonthlyBusinessFinance);
        } else if (id === requestId.current) {
          setMonthlyFinanceError(monthlyBody.error || "Monthly profit is temporarily unavailable. Open Reports to retry.");
        }
        const expenseBody = expensesResponse ? await expensesResponse.json().catch(() => ({})) : {};
        if (expensesResponse?.ok && Array.isArray(expenseBody.expenses)) {
          if (id === requestId.current) setRecentExpenses(expenseBody.expenses.slice(0, 5) as ExpenseActivity[]);
        } else if (id === requestId.current) {
          setRecentExpensesError(expenseBody.error || "The expense register is temporarily unavailable.");
        }
      }
      if (!response) throw new Error("Live dashboard figures are temporarily unavailable.");
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.error || "Live dashboard figures are temporarily unavailable.");
      }
      if (!body.operations || !body.inventory) {
        throw new Error("The report response was incomplete. Please refresh to retry.");
      }
      if (id === requestId.current) setReport(body as ReportSummary);
    } catch (cause) {
      if (id === requestId.current) {
        setReport(null);
        setError(cause instanceof Error ? cause.message : "Could not load dashboard figures.");
      }
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setMonthlyFinanceLoading(false);
        setRecentExpensesLoading(false);
      }
    }
  }, [role]);

  useEffect(() => {
    void loadReport();
    return () => {
      requestId.current += 1;
    };
  }, [loadReport]);

  useGSAP(
    () => {
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      gsap.fromTo(
        "[data-reveal]",
        { autoAlpha: 0, y: 10 },
        { autoAlpha: 1, y: 0, duration: 0.42, stagger: 0.055, ease: "power2.out" },
      );
    },
    { scope: rootRef },
  );

  const lowStockProducts = useMemo(
    () =>
      products
        .filter((product) => product.active && product.stock <= Math.max(product.minimum_stock, 2))
        .sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name)),
    [products],
  );
  const finance = report?.finance;
  const collectedPercent = finance && finance.revenue > 0
    ? Math.round((finance.collected / finance.revenue) * 100)
    : 0;
  const collectionProgress = Math.min(100, Math.max(0, collectedPercent));

  const metrics: Metric[] = useMemo(() => {
    const unavailable = loading && !report;
    const value = (raw: number | undefined) =>
      unavailable ? "…" : raw === undefined ? "—" : raw.toLocaleString("en-RW");

    if (role === "BOSS") {
      return [
        {
          label: "Sales revenue",
          value: unavailable ? "…" : report?.finance ? money(report.finance.revenue) : "—",
          detail: report?.finance ? `Collected ${money(report.finance.collected)} · last 30 days` : "Last 30 days · owner view",
          icon: CircleDollarSign,
          tone: "lime",
        },
        {
          label: "Completed invoices",
          value: value(report?.operations.sales_count),
          detail: "Completed sales · last 30 days",
          icon: ReceiptText,
        },
        {
          label: "Open repairs received",
          value: value(report?.operations.repairs_open),
          detail: `Of ${value(report?.operations.repairs_received)} jobs received · last 30 days`,
          icon: Wrench,
          tone: "blue",
        },
        {
          label: "Low-stock products",
          value: value(report?.inventory.low_stock),
          detail: "At or below the configured restock threshold",
          icon: TriangleAlert,
          tone: "amber",
        },
      ];
    }

    return [
      {
        label: "Completed sales",
        value: value(report?.operations.sales_count),
        detail: "Completed invoices · last 30 days",
        icon: ShoppingCart,
        tone: "lime",
      },
      {
        label: "Open repairs received",
        value: value(report?.operations.repairs_open),
        detail: `Of ${value(report?.operations.repairs_received)} jobs received · last 30 days`,
        icon: Wrench,
        tone: "blue",
      },
      {
        label: "Physical stock units",
        value: value(report?.inventory.units_on_hand),
        detail: `${value(report?.inventory.active_products)} active products`,
        icon: PackageCheck,
      },
      {
        label: "Low-stock products",
        value: value(report?.inventory.low_stock),
        detail: "At or below the configured restock threshold",
        icon: TriangleAlert,
        tone: "amber",
      },
    ];
  }, [loading, report, role]);

  const periodLabel = report
    ? `${displayDate(report.period.from)} – ${displayDate(report.period.to)}`
    : "Last 30 days";
  const shownLowStock = lowStockProducts.slice(0, 5);
  const activity = report?.daily_activity || [];
  const activityMax = Math.max(1, ...activity.flatMap((day) => [day.sales, day.repairs]));
  const salesInWeek = activity.reduce((total, day) => total + day.sales, 0);
  const repairsInWeek = activity.reduce((total, day) => total + day.repairs, 0);
  const threshold = (product: Product) => Math.max(product.minimum_stock, 2);
  const actions: {
    title: string;
    detail: string;
    icon: LucideIcon;
    tab: string;
    accent: "lime" | "blue" | "amber";
    badge?: number;
  }[] = [
    { title: "Sales", detail: "Record a counter sale", icon: ShoppingCart, tab: "Sales", accent: "lime" },
    {
      title: "Recent invoices",
      detail: unreadSaleAlerts ? `${unreadSaleAlerts} new sale alert${unreadSaleAlerts === 1 ? "" : "s"}` : "Review sold items and quantities",
      icon: ReceiptText,
      tab: "Recent invoices",
      accent: "blue",
      badge: unreadSaleAlerts,
    },
    { title: "Repairs", detail: "Open the workshop queue", icon: Wrench, tab: "Repairs", accent: "amber" },
    { title: "Inventory", detail: "Check product stock", icon: Boxes, tab: "Inventory", accent: "lime" },
  ];

  return (
    <div ref={rootRef} className={styles.root} data-theme={theme}>
      <section className={styles.hero} data-reveal aria-labelledby="garage-overview-title">
        <div className={styles.heroTop}>
          <div>
            <div className={styles.eyebrow}>
              <span className={styles.brandMark} aria-hidden="true"><Boxes size={16} /></span>
              PANTHER LEGACY GARAGE <span className={styles.eyebrowDivider}>/</span> RWANDA
            </div>
            <h2 id="garage-overview-title" className={styles.heading}>The garage, at a glance.</h2>
            <p className={styles.subtitle}>
              A clear view of recorded sales, workshop activity and on-hand stock.
            </p>
          </div>
          <div className={styles.heroActions}>
            <span className={styles.liveBadge} aria-live="polite">
              <i aria-hidden="true" /> {error ? "UPDATE ISSUE" : loading ? "UPDATING" : "LIVE RECORDS"}
            </span>
            <button
              type="button"
              className={styles.refreshButton}
              onClick={() => {
                void loadReport();
                void onRefreshProducts().catch(() => {
                  setError("Product records could not be refreshed; the visible stock list may be out of date.");
                });
              }}
              disabled={loading}
              aria-label="Refresh dashboard report"
              title="Refresh dashboard report"
            >
              <RefreshCw size={15} className={loading ? styles.spinning : undefined} />
              <span>{loading ? "Refreshing" : "Refresh"}</span>
            </button>
          </div>
        </div>

        <div className={styles.heroFoot}>
          <span><Clock3 size={13} /> {periodLabel}</span>
          <span><ShieldCheck size={13} /> {role === "BOSS" ? "Owner overview" : "Staff overview"}</span>
          <span>Figures from authenticated garage reports</span>
        </div>
      </section>

      {error && (
        <div className={styles.errorNotice} role="alert">
          <TriangleAlert size={16} />
          <span>{error} Existing stock records remain available below.</span>
          <button type="button" onClick={() => void loadReport()}>Retry</button>
        </div>
      )}

      <section className={styles.metrics} aria-label="Garage summary" aria-busy={loading}>
        {metrics.map((metric) => (
          <article
            key={metric.label}
            className={styles.metric}
            data-tone={metric.tone || "neutral"}
            data-reveal
          >
            <div className={styles.metricTop}>
              <span>{metric.label}</span>
              <span className={styles.metricIcon}><metric.icon size={17} /></span>
            </div>
            <strong className={styles.metricValue}>{metric.value}</strong>
            <span className={styles.metricDetail}>{metric.detail}</span>
          </article>
        ))}
      </section>

      {role === "BOSS" && (
        <section className={`${styles.panel} ${styles.ownerFinance}`} data-reveal aria-labelledby="owner-finance-title" aria-busy={loading}>
          <div className={styles.panelHeading}>
            <div>
              <p className={styles.panelEyebrow}>OWNER FINANCIAL SNAPSHOT</p>
              <h3 id="owner-finance-title">Collections &amp; commitments</h3>
              <p className={styles.panelDescription}>
                Recorded sales, customer balances, supplier invoices, and expenses · {periodLabel}.
              </p>
            </div>
            <button type="button" className={styles.textAction} onClick={() => onNavigate("Reports")}>
              Open reports <ArrowRight size={14} />
            </button>
          </div>

          <div className={styles.financeGrid}>
            <article className={styles.financeCard}>
              <span className={styles.financeLabel}>Sales revenue</span>
              <strong className={styles.financeValue}>{loading && !report ? "…" : finance ? money(finance.revenue) : "—"}</strong>
              <div className={styles.financeMeta}>
                <span>Collected</span>
                <b>{loading && !report ? "…" : finance ? money(finance.collected) : "—"}</b>
              </div>
              <div className={styles.collectionTrack} role="progressbar" aria-label="Collected as a share of sales revenue" aria-valuemin={0} aria-valuemax={100} aria-valuenow={collectionProgress}>
                <span style={{ width: `${collectionProgress}%` }} />
              </div>
              <span className={styles.financeDetail}>
                {finance?.revenue ? `${collectedPercent}% of recorded revenue collected` : "No completed sales recorded in this period"}
              </span>
            </article>

            <article className={styles.financeCard}>
              <span className={styles.financeLabel}>Customer receivables</span>
              <strong className={styles.financeValue}>{loading && !report ? "…" : finance ? money(finance.customer_balance) : "—"}</strong>
              <span className={styles.financeDetail}>Balance due on completed sales recorded in this period.</span>
            </article>

            <article className={styles.financeCard}>
              <span className={styles.financeLabel}>Supplier invoice outstanding</span>
              <strong className={styles.financeValue}>{loading && !report ? "…" : finance ? money(finance.supplier_invoice_outstanding) : "—"}</strong>
              <span className={styles.financeDetail}>Unpaid amounts on supplier invoices recorded in this period.</span>
            </article>

            <article className={styles.financeCard}>
              <span className={styles.financeLabel}>Expense control</span>
              <div className={styles.financeMeta}>
                <span>Pending approval</span>
                <b>{loading && !report ? "…" : finance ? money(finance.pending_expenses) : "—"}</b>
              </div>
              <div className={styles.financeMeta}>
                <span>Approved</span>
                <b>{loading && !report ? "…" : finance ? money(finance.approved_expenses) : "—"}</b>
              </div>
              <span className={styles.financeDetail}>Expense records dated in this period.</span>
            </article>
          </div>

          <div className={styles.netProfitSummary} aria-live="polite" aria-busy={monthlyFinanceLoading}>
            <div className={styles.netProfitCopy}>
              <p className={styles.panelEyebrow}>MONTH TO DATE · OWNER</p>
              <h4>Net profit</h4>
              <p className={styles.financeDetail}>
                Cost-based gross profit minus approved operating expenses. Pending expenses are excluded; above-list premiums are not added a second time.
              </p>
            </div>
            <div className={styles.netProfitResult}>
              <strong className={styles.financeValue}>
                {monthlyFinanceLoading ? "…" : typeof monthlyFinance?.net_profit === "number" ? money(monthlyFinance.net_profit) : "Not available"}
              </strong>
              <span className={styles.financeDetail}>
                {monthlyFinanceLoading
                  ? "Calculating from this month’s recorded transactions…"
                  : typeof monthlyFinance?.net_profit === "number"
                    ? `Gross profit ${money(monthlyFinance.gross_profit || 0)} − approved expenses ${money(monthlyFinance.operating_expenses)} · pending ${money(monthlyFinance.pending_operating_expenses)} excluded`
                    : monthlyFinanceError || "Cost records are incomplete; this result is not shown as zero."}
              </span>
            </div>
            <button type="button" className={styles.textAction} onClick={() => onNavigate("Reports")}>
              Review report <ArrowRight size={14} />
            </button>
          </div>

          <section className={styles.recentExpensePanel} aria-labelledby="recent-expenses-title" aria-busy={recentExpensesLoading}>
            <div className={styles.recentExpenseHeader}>
              <div>
                <p className={styles.panelEyebrow}>LATEST RECORDED ENTRIES</p>
                <h4 id="recent-expenses-title">Expense register</h4>
              </div>
              <button type="button" className={styles.textAction} onClick={() => onNavigate("Expenses")}>
                View all expenses <ArrowRight size={14} />
              </button>
            </div>
            {recentExpensesLoading ? (
              <p className={styles.recentExpenseEmpty}>Loading expense entries…</p>
            ) : recentExpensesError ? (
              <p className={styles.recentExpenseEmpty}>{recentExpensesError}</p>
            ) : recentExpenses.length ? (
              <div className={styles.recentExpenseList}>
                {recentExpenses.map((expense) => (
                  <article className={styles.recentExpenseRow} key={expense.id}>
                    <div className={styles.recentExpenseCopy}>
                      <strong>{expense.description}</strong>
                      <span>{expense.category} · expense date {displayDate(expense.expense_date)} · recorded {displayTimestamp(expense.created_at)}</span>
                    </div>
                    <div className={styles.recentExpenseAmount}>
                      <b>{money(Number(expense.amount))}</b>
                      <span data-status={expense.status}>{expense.status}</span>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className={styles.recentExpenseEmpty}>
                <span>No expenses have been recorded yet.</span>
                <button type="button" className={styles.textAction} onClick={() => onNavigate("Expenses")}>
                  Record first expense <ArrowRight size={14} />
                </button>
              </div>
            )}
          </section>
        </section>
      )}

      <div className={styles.contentGrid}>
        <section className={styles.panel} data-reveal aria-labelledby="stock-attention-title">
          <div className={styles.panelHeading}>
            <div>
              <p className={styles.panelEyebrow}>INVENTORY WATCH</p>
              <h3 id="stock-attention-title">Attention required</h3>
              <p className={styles.panelDescription}>
                Live product records at or below their restock threshold.
              </p>
            </div>
            <button type="button" className={styles.textAction} onClick={() => onNavigate("Inventory")}>
              Inventory <ArrowRight size={14} />
            </button>
          </div>

          {shownLowStock.length ? (
            <div className={styles.stockList}>
              {shownLowStock.map((product) => {
                const restockAt = threshold(product);
                const fill = Math.max(3, Math.min(100, (product.stock / Math.max(restockAt * 2, 1)) * 100));
                return (
                  <div className={styles.stockItem} key={product.id}>
                    <div className={styles.stockInfo}>
                      <span className={styles.stockName}>{product.name}</span>
                      <span className={styles.stockMeta}>{product.sku}</span>
                    </div>
                    <div className={styles.stockQuantity}>
                      <strong>{product.stock}</strong><span> / {restockAt}</span>
                    </div>
                    <div
                      className={styles.stockTrack}
                      role="progressbar"
                      aria-label={`${product.name} stock level`}
                      aria-valuemin={0}
                      aria-valuemax={restockAt * 2}
                      aria-valuenow={Math.min(product.stock, restockAt * 2)}
                    >
                      <span style={{ width: `${fill}%` }} />
                    </div>
                  </div>
                );
              })}
              {lowStockProducts.length > shownLowStock.length && (
                <button type="button" className={styles.moreStock} onClick={() => onNavigate("Inventory")}>
                  View {lowStockProducts.length - shownLowStock.length} more low-stock items <ArrowRight size={13} />
                </button>
              )}
            </div>
          ) : (
            <div className={styles.emptyState}>
              <PackageCheck size={21} />
              <div>
                <strong>{products.length ? "No low-stock products" : "No products registered"}</strong>
                <p>{products.length ? "No active items are currently at their restock threshold." : "Register products to start tracking stock."}</p>
              </div>
            </div>
          )}
        </section>

        <section className={styles.panel} data-reveal aria-labelledby="quick-actions-title">
          <div className={styles.panelHeading}>
            <div>
              <p className={styles.panelEyebrow}>WORKSPACE</p>
              <h3 id="quick-actions-title">Quick actions</h3>
              <p className={styles.panelDescription}>Jump straight into the garage workflow.</p>
            </div>
          </div>
          <div className={styles.actionList}>
            {actions.map((action) => (
              <button
                type="button"
                key={action.tab}
                className={styles.actionButton}
                data-accent={action.accent}
                onClick={() => onNavigate(action.tab)}
              >
                <span className={styles.actionIcon}><action.icon size={17} /></span>
                <span className={styles.actionCopy}>
                  <strong>{action.title}</strong>
                  <small>{action.detail}</small>
                </span>
                {action.badge ? <span className={styles.actionBadge} aria-label={`${action.badge} unread sale alerts`}>{action.badge > 9 ? "9+" : action.badge}</span> : null}
                <ArrowRight size={15} className={styles.actionArrow} />
              </button>
            ))}
          </div>
          <div className={styles.trustNote}>
            <ShieldCheck size={15} />
            <span>Access and financial visibility follow your {role === "BOSS" ? "owner" : "staff"} permissions.</span>
          </div>
        </section>
      </div>

      <section className={styles.activityPanel} data-reveal aria-labelledby="activity-title" aria-busy={loading}>
        <div className={styles.activityHeading}>
          <div>
            <p className={styles.panelEyebrow}>LAST 7 DAYS</p>
            <h3 id="activity-title">Sales &amp; workshop pulse</h3>
            <p className={styles.panelDescription}>Completed sales and repair jobs received, by day.</p>
          </div>
          <div className={styles.activityTotals} aria-label={`${salesInWeek} completed sales and ${repairsInWeek} repair jobs over the last seven days`}>
            <span><strong>{loading && !report ? "…" : salesInWeek}</strong> sales</span>
            <span><strong>{loading && !report ? "…" : repairsInWeek}</strong> repairs</span>
          </div>
        </div>
        {activity.length ? (
          <div className={styles.activityChart} role="img" aria-label={`Daily totals ending ${displayDate(report!.period.to)}. ${activity.map((day) => `${day.day}: ${day.sales} sales and ${day.repairs} repairs`).join("; ")}.`}>
            {activity.map((day) => (
              <div className={styles.activityDay} key={day.date} title={`${day.day}: ${day.sales} sales, ${day.repairs} repairs`}>
                <div className={styles.activityBars} aria-hidden="true">
                  <span className={styles.salesBar} style={{ height: `${day.sales ? Math.max(7, day.sales / activityMax * 68) : 0}px` }} />
                  <span className={styles.repairsBar} style={{ height: `${day.repairs ? Math.max(7, day.repairs / activityMax * 68) : 0}px` }} />
                </div>
                <div className={styles.activityCounts} aria-hidden="true"><span>{day.sales}</span><span>{day.repairs}</span></div>
                <span className={styles.activityDayLabel}>{day.day}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className={styles.activityEmpty} role="status">{loading ? "Loading the latest activity…" : "No recorded activity for this period yet."}</div>
        )}
        <div className={styles.activityLegend} aria-hidden="true">
          <span><i className={styles.salesKey} /> Sales</span><span><i className={styles.repairsKey} /> Repairs received</span>
        </div>
      </section>

      <div className={styles.footer} data-reveal>
        <span>Panther Garage · data shown from recorded transactions only</span>
        {role === "BOSS" ? (
          <button type="button" onClick={() => onNavigate("Insights")}>
            Open business insights <ArrowRight size={13} />
          </button>
        ) : (
          <button type="button" onClick={() => onNavigate("Sales")}>
            Open sales <ArrowRight size={13} />
          </button>
        )}
      </div>
    </div>
  );
}
