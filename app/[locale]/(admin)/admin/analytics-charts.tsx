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

// Kisalora Brand Chart Palette: Forest Green, Antique Gold, Warm Ivory, Sage, Coral — ZERO purple!
const CHART_COLORS = ["#DFBE78", "#8EC4A0", "#4A9E7D", "#C89B4B", "#E08972", "#9FB8A8"];

const TOOLTIP_STYLE = {
  backgroundColor: "#16191C",
  border: "1px solid #2D3D35",
  borderRadius: "10px",
  color: "#F1EFE7",
  fontSize: "12px",
};

export function RevenueGrowthChart({
  data,
  labels,
}: {
  data: Array<{ date: string; signups: number; subscriptionUsd: number; topupUsd: number; discountUsd: number }>;
  labels: { subscription: string; topup: string; signups: string };
}) {
  return (
    <div style={{ width: "100%", height: 290 }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#232B27" strokeDasharray="3 3" />
          <XAxis dataKey="date" stroke="#9BA69F" fontSize={11} />
          <YAxis stroke="#9BA69F" fontSize={11} />
          <Tooltip contentStyle={TOOLTIP_STYLE} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Area type="monotone" dataKey="subscriptionUsd" name={labels.subscription} stroke="#DFBE78" fill="#DFBE78" fillOpacity={0.28} />
          <Area type="monotone" dataKey="topupUsd" name={labels.topup} stroke="#8EC4A0" fill="#8EC4A0" fillOpacity={0.24} />
          <Area type="monotone" dataKey="signups" name={labels.signups} stroke="#4A9E7D" fill="#4A9E7D" fillOpacity={0.18} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DiscoveryChannelChart({
  data,
  labels,
}: {
  data: Array<{ source: string; count: number; paidConversions: number }>;
  labels: { users: string; paid: string };
}) {
  return (
    <div style={{ width: "100%", height: 270 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 6, right: 18, left: 24, bottom: 6 }}>
          <CartesianGrid stroke="#232B27" strokeDasharray="3 3" />
          <XAxis type="number" stroke="#9BA69F" fontSize={11} />
          <YAxis type="category" dataKey="source" stroke="#F1EFE7" fontSize={11} width={110} />
          <Tooltip contentStyle={TOOLTIP_STYLE} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="count" name={labels.users} fill="#8EC4A0" radius={[0, 4, 4, 0]} />
          <Bar dataKey="paidConversions" name={labels.paid} fill="#DFBE78" radius={[0, 4, 4, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BreakdownDonutChart({
  data,
}: {
  data: Array<{ name: string; value: number }>;
}) {
  return (
    <div style={{ width: "100%", height: 240 }}>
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
}: {
  data: Array<{ kind: string; jobs: number; creditsSpent: number }>;
  labels: { jobs: string; credits: string };
}) {
  return (
    <div style={{ width: "100%", height: 250 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
          <CartesianGrid stroke="#232B27" strokeDasharray="3 3" />
          <XAxis dataKey="kind" stroke="#F1EFE7" fontSize={11} />
          <YAxis stroke="#9BA69F" fontSize={11} />
          <Tooltip contentStyle={TOOLTIP_STYLE} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="jobs" name={labels.jobs} fill="#4A9E7D" radius={[4, 4, 0, 0]} />
          <Bar dataKey="creditsSpent" name={labels.credits} fill="#DFBE78" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
