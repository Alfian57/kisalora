"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AdminEmpty } from "./admin-ui";
import styles from "./admin.module.css";

// Kisalora Brand Chart Palette: Antique Gold, Sage, Forest Green, Ochre, Coral, Mist — zero purple
const CHART_COLORS = ["#e0bf7a", "#93c6a4", "#4a9e7d", "#c89b4b", "#e08972", "#9fb8a8"];

const TOOLTIP_STYLE = {
  backgroundColor: "#181b1e",
  border: "1px solid #303539",
  borderRadius: "10px",
  color: "#f1efe7",
  fontSize: "12px",
};

export function RevenueGrowthChart({
  data,
  labels,
  emptyLabel,
}: {
  data: Array<{ date: string; signups: number; subscriptionUsd: number; topupUsd: number; discountUsd: number }>;
  labels: { subscription: string; topup: string; signups: string };
  emptyLabel: string;
}) {
  if (!data.length) return <AdminEmpty icon="layers" title={emptyLabel} compact />;
  return (
    <div className={styles.chartTall}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#262c2e" strokeDasharray="3 3" />
          <XAxis dataKey="date" stroke="#abb3b5" fontSize={11} />
          <YAxis stroke="#abb3b5" fontSize={11} />
          <Tooltip contentStyle={TOOLTIP_STYLE} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Area type="monotone" dataKey="subscriptionUsd" name={labels.subscription} stroke="#e0bf7a" fill="#e0bf7a" fillOpacity={0.26} />
          <Area type="monotone" dataKey="topupUsd" name={labels.topup} stroke="#93c6a4" fill="#93c6a4" fillOpacity={0.22} />
          <Area type="monotone" dataKey="signups" name={labels.signups} stroke="#4a9e7d" fill="#4a9e7d" fillOpacity={0.18} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DiscoveryChannelChart({
  data,
  labels,
  emptyLabel,
}: {
  data: Array<{ source: string; count: number; paidConversions: number }>;
  labels: { users: string; paid: string };
  emptyLabel: string;
}) {
  if (!data.length) return <AdminEmpty icon="layers" title={emptyLabel} compact />;
  return (
    <div className={styles.chartMedium}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 6, right: 18, left: 24, bottom: 6 }}>
          <CartesianGrid stroke="#262c2e" strokeDasharray="3 3" />
          <XAxis type="number" stroke="#abb3b5" fontSize={11} />
          <YAxis type="category" dataKey="source" stroke="#f1efe7" fontSize={11} width={110} />
          <Tooltip contentStyle={TOOLTIP_STYLE} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="count" name={labels.users} fill="#93c6a4" radius={[0, 4, 4, 0]} />
          <Bar dataKey="paidConversions" name={labels.paid} fill="#e0bf7a" radius={[0, 4, 4, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BreakdownDonutChart({
  data,
  emptyLabel,
}: {
  data: Array<{ name: string; value: number }>;
  emptyLabel: string;
}) {
  if (!data.length || data.every((item) => item.value === 0)) {
    return <AdminEmpty icon="layers" title={emptyLabel} compact />;
  }
  return (
    <div className={styles.chartDonut}>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            nameKey="name"
            cx="50%"
            cy="50%"
            innerRadius={52}
            outerRadius={84}
            paddingAngle={3}
          >
            {data.map((entry, idx) => (
              <Cell key={entry.name} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
            ))}
          </Pie>
          <Tooltip contentStyle={TOOLTIP_STYLE} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

export function AiUsageBarChart({
  data,
  labels,
  emptyLabel,
}: {
  data: Array<{ kind: string; jobs: number; creditsSpent: number }>;
  labels: { jobs: string; credits: string };
  emptyLabel: string;
}) {
  if (!data.length) return <AdminEmpty icon="layers" title={emptyLabel} compact />;
  return (
    <div className={styles.chartBar}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
          <CartesianGrid stroke="#262c2e" strokeDasharray="3 3" />
          <XAxis dataKey="kind" stroke="#f1efe7" fontSize={11} />
          <YAxis stroke="#abb3b5" fontSize={11} />
          <Tooltip contentStyle={TOOLTIP_STYLE} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="jobs" name={labels.jobs} fill="#4a9e7d" radius={[4, 4, 0, 0]} />
          <Bar dataKey="creditsSpent" name={labels.credits} fill="#e0bf7a" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
