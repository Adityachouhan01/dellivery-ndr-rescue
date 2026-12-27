import { useState } from "react";
import {
  Package,
  Clock3,
  ShieldCheck,
  Users,
  ArrowRight,
  CalendarDays,
  ChartPie,
  ChartColumn,
} from "lucide-react";
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import { Heading, title, State, Select, date } from "../components/ui.js";
import { useData } from "../hooks/useData.js";
import type { Stats, Page, Brand, Health, Session } from "../types/index.js";
import { Table } from "../components/Table.js";
import { query } from "../services/api.js";
const colors = [
  "#3065e7",
  "#13b5a4",
  "#f6b147",
  "#9069df",
  "#ee7283",
  "#7298f5",
  "#8c9ab4",
];
function Donut({
  items,
  label,
  total,
}: {
  items: Stats["reason"];
  label: string;
  total: number;
}) {
  return (
    <section className="panel">
      <h2>
        <ChartPie />
        {label}
      </h2>
      <div className="donut">
        <div className="distribution">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                isAnimationActive={false}
                data={items}
                innerRadius="71%"
                outerRadius="98%"
                startAngle={90}
                endAngle={-270}
                paddingAngle={1.8}
                stroke="none"
                dataKey="value"
              >
                {items.map((x, i) => (
                  <Cell key={x.name} fill={colors[i % 7]} />
                ))}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <div>
            <b>{total}</b>
            <small>Total cases</small>
          </div>
        </div>
        <div className="legend">
          {items.map((x, i) => (
            <div key={x.name}>
              <i style={{ background: colors[i % 7] }} />
              {title(x.name)}
              <b>{x.value}</b>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
function Bars({
  items,
  label,
  total,
}: {
  items: Stats["state"];
  label: string;
  total: number;
}) {
  return (
    <section className="panel">
      <h2>
        <ChartColumn />
        {label}
      </h2>
      <div className="bars">
        {items.map((x, i) => (
          <div key={x.name}>
            <span>{x.name === "boAt" ? x.name : title(x.name)}</span>
            <div>
              <i
                style={{
                  width: (x.value / items[0].value) * 100 + "%",
                  background: colors[i % 7],
                }}
              />
            </div>
            <b>{x.value}</b>
            <small>{Math.round((x.value / total) * 100)}%</small>
          </div>
        ))}
      </div>
    </section>
  );
}
const percent = (n: number, d: number) =>
  d ? ((n * 100) / d).toFixed(1).replace(".0", "") + "%" : "—";
export default function Dashboard({
  page,
  session,
  overview,
}: {
  page: string;
  session: Session;
  overview: ReturnType<typeof useData<Stats>>;
}) {
  const [period, choose] = useState("All time"),
    [brand, filter] = useState("");
  const from =
    period === "All time"
      ? ""
      : new Date(
          Date.now() + 19800000 - (period === "Today" ? 0 : 6) * 86400000,
        )
          .toISOString()
          .slice(0, 10);
  const qs = query({ from, brand });
  const custom = useData<Stats>(qs ? "ops/metrics?" + qs : "", 30000);
  const { data: d, error, at } = qs ? custom : overview;
  const manager = session.role === "manager";
  const health = useData<Health>(manager ? "ops/automation" : "", 30000);
  const analytics = page === "analytics";
  const recent = useData<Page>(
    analytics ? "" : "ops/shipments?size=5&" + qs,
    30000,
  );
  const brands = useData<Brand[]>("ops/brands");
  return (
    <>
      <Heading
        name={analytics ? "Analytics" : "Operations overview"}
        info={
          "Synthetic cases · " +
          (at ? "Updated " + date(at) + " IST" : "Persistent local workspace")
        }
      >
        <Select
          label="Brands"
          value={brand}
          options={brands.data?.map((x) => x.label) ?? []}
          change={filter}
        />
        <div className="period">
          <CalendarDays />
          <Select
            all={false}
            label="Period"
            value={period}
            options={["All time", "Today", "Last 7 days"]}
            change={choose}
          />
        </div>
      </Heading>
      {error && <State error={error} />}
      {!d ? (
        !error && <State />
      ) : !d.total ? (
        <State empty />
      ) : (
        <>
          <div className="kpis">
            {(
              [
                ["Total NDRs", d.total, "Unique events", Package, "blue"],
                [
                  "Open cases",
                  d.open,
                  percent(d.open, d.total) + " of all cases",
                  Clock3,
                  "gold",
                ],
                [
                  "Recovery actions",
                  d.verified,
                  percent(d.verified, d.total) + " action rate",
                  ShieldCheck,
                  "teal",
                ],
                [
                  "Human review",
                  d.review,
                  "Queued or assigned",
                  Users,
                  "purple",
                ],
              ] as const
            ).map(([name, value, desc, Icon, color]) => (
              <section key={name} className={"kpi " + color}>
                <div>
                  <span>{name}</span>
                  <b>{value}</b>
                  <small>{desc}</small>
                </div>
                <i>
                  <Icon />
                </i>
              </section>
            ))}
          </div>
          <div className="charts">
            {analytics ? (
              <>
                <Donut
                  label="Language distribution"
                  items={d.language}
                  total={d.total}
                />
                <Bars label="Cases by brand" items={d.brand} total={d.total} />
              </>
            ) : (
              <>
                <Donut
                  label="Failure reasons"
                  items={d.reason}
                  total={d.total}
                />
                <Bars
                  label="Conversation status"
                  items={d.state}
                  total={d.total}
                />
              </>
            )}
          </div>
          {!analytics && (
            <section className="panel tablepanel">
              <h2>
                Recent shipments
                <a href={"/ops/shipments?" + qs}>
                  View all <ArrowRight />
                </a>
              </h2>
              {recent.data ? (
                <Table rows={recent.data.rows} />
              ) : (
                <State error={recent.error} />
              )}
            </section>
          )}
          <section className="panel">
            <h2>Case performance</h2>
            <div className="facts">
              {Object.entries({
                "Sessions initiated": d.initiated,
                "Customer responses": d.responses,
                "Resolved cases": d.resolved,
                "Median resolution":
                  d.median == null
                    ? "Unavailable"
                    : d.median < 1000
                      ? "< 1 sec"
                      : Math.round(d.median / 1000) + " sec",
                "Eligibility holds": d.holds,
                "Failed or uncertain": d.failed,
                "External outreach": "Disabled",
                ...(manager
                  ? {
                      Database: health.error
                        ? "Unavailable"
                        : health.data
                          ? "Connected"
                          : "Checking",

                      "Last successful sync": health.data?.lastSync
                        ? date(health.data.lastSync)
                        : "No recorded sync",
                    }
                  : {}),
                "TMS mode": session.review
                  ? "Reviewer simulation"
                  : "Local simulator",
                "Verified rescue rate": "Unavailable",
                "Cost per rescue": "Unavailable",
              }).map(([k, v]) => (
                <div key={k}>
                  <small>{k}</small>
                  <strong>{v}</strong>
                </div>
              ))}
            </div>
            <p>
              Recovery actions count verified simulator reschedules, address
              corrections and prepaid initiations. The denominator is all NDRs
              in this cohort. Delivery and payment settlement are unverified.
            </p>
          </section>
          {analytics && (
            <section className="panel">
              <h2>Resolution trend</h2>
              {d.trend.length > 1 ? (
                <ResponsiveContainer width="100%" height={200}>
                  <AreaChart data={[...d.trend].reverse()}>
                    <XAxis dataKey="name" />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Area fill="#dceaff" dataKey="value" stroke="#3065e7" />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <p>At least two days of recorded resolutions are needed.</p>
              )}
            </section>
          )}
        </>
      )}
    </>
  );
}
