import Link from "next/link";
import { Icon, type IconName } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import styles from "./overview.module.css";

export type DonutSlice = {
  key: string;
  label: string;
  value: number;
  displayValue?: string;
  color: string;
};

export function ChartEmptyState({
  icon,
  title,
  description,
  compact = false,
}: {
  icon: IconName;
  title: string;
  description?: string;
  compact?: boolean;
}) {
  return (
    <div className={`${styles.emptyState}${compact ? ` ${styles.emptyStateCompact}` : ""}`}>
      <span className={styles.emptyIcon} aria-hidden="true">
        <Icon name={icon} size={compact ? 20 : 24} />
      </span>
      <strong>{title}</strong>
      {description && <p>{description}</p>}
    </div>
  );
}

export function DonutChart({
  slices,
  centerValue,
  centerLabel,
  emptyIcon = "storyboard",
  emptyTitle,
  emptyLabel,
}: {
  slices: DonutSlice[];
  centerValue: string;
  centerLabel: string;
  emptyIcon?: IconName;
  emptyTitle: string;
  emptyLabel: string;
}) {
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  if (total <= 0) {
    return <ChartEmptyState icon={emptyIcon} title={emptyTitle} description={emptyLabel} />;
  }

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const segments = slices.reduce<Array<DonutSlice & { dash: number; offset: number }>>((acc, slice) => {
    const used = acc.reduce((sum, item) => sum + item.dash, 0);
    const dash = (slice.value / total) * circumference;
    return [...acc, { ...slice, dash, offset: used }];
  }, []);

  return (
    <div className={styles.donutLayout}>
      <div className={styles.donutFigure}>
        <svg viewBox="0 0 140 140" className={styles.donutSvg} role="img" aria-label={`${centerValue} ${centerLabel}`}>
          <circle cx="70" cy="70" r={radius} fill="none" stroke="#252b2e" strokeWidth="15" />
          {segments.map((seg) => seg.value > 0 && (
            <circle
              key={seg.key}
              cx="70"
              cy="70"
              r={radius}
              fill="none"
              stroke={seg.color}
              strokeWidth="15"
              strokeDasharray={`${seg.dash} ${circumference - seg.dash}`}
              strokeDashoffset={-seg.offset}
              transform="rotate(-90 70 70)"
            />
          ))}
        </svg>
        <div className={styles.donutCenter}>
          <strong>{centerValue}</strong>
          <span>{centerLabel}</span>
        </div>
      </div>

      <ul className={styles.legend}>
        {slices.map((slice) => {
          const pct = Math.round((slice.value / total) * 100);
          return (
            <li key={slice.key}>
              <span className={styles.legendDot} style={{ background: slice.color }} />
              <span className={styles.legendLabel}>{slice.label}</span>
              <strong className={styles.legendValue}>{slice.displayValue ?? slice.value}</strong>
              <small className={styles.legendPct}>{pct}%</small>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function KpiCard({
  icon,
  label,
  value,
  unit,
  quota,
  percent,
  sub,
  href,
}: {
  icon: IconName;
  label: string;
  value: string;
  unit?: string;
  quota?: string;
  percent?: number;
  sub: string;
  href?: string;
}) {
  const clamped = percent === undefined ? undefined : Math.max(0, Math.min(100, Math.round(percent)));
  const body = (
    <>
      <div className={styles.kpiTop}>
        <span className={styles.kpiIcon}><Icon name={icon} size={16} /></span>
        <span className={styles.kpiLabel}>{label}</span>
        {quota ? (
          <span className={styles.kpiQuota}>{quota}</span>
        ) : href ? (
          <span className={styles.kpiArrow} aria-hidden="true">↗</span>
        ) : null}
      </div>
      <strong className={styles.kpiValue}>
        {value}
        {unit && <span className={styles.kpiUnit}>{unit}</span>}
      </strong>
      <div className={styles.meterTrack} aria-hidden="true">
        <span
          className={styles.meterFill}
          data-warn={(clamped !== undefined && clamped >= 90) || undefined}
          data-neutral={clamped === undefined || undefined}
          style={{ width: clamped === undefined ? "100%" : `${clamped}%` }}
        />
      </div>
      <Tooltip content={sub} side="bottom">
        <small className={styles.kpiSub}>{sub}</small>
      </Tooltip>
    </>
  );

  if (href) {
    return (
      <Link href={href} className={`${styles.kpiCard} ${styles.kpiLink}`}>
        {body}
      </Link>
    );
  }

  return <article className={styles.kpiCard}>{body}</article>;
}

export function HorizontalMeterList({
  rows,
  emptyIcon = "globe",
  emptyTitle,
  emptyLabel,
  columns = 1,
}: {
  rows: Array<{ key: string; label: string; value: number; max: number; caption: string; color?: string }>;
  emptyIcon?: IconName;
  emptyTitle: string;
  emptyLabel: string;
  columns?: 1 | 2;
}) {
  if (!rows.length) {
    return <ChartEmptyState icon={emptyIcon} title={emptyTitle} description={emptyLabel} compact />;
  }
  return (
    <div className={columns === 2 ? `${styles.barList} ${styles.barListTwoCol}` : styles.barList}>
      {rows.map((row) => {
        const pct = row.max > 0 ? Math.min(100, Math.round((row.value / row.max) * 100)) : 0;
        return (
          <div key={row.key} className={styles.barRow}>
            <div className={styles.barHead}>
              <span>{row.label}</span>
              <strong>{row.caption}</strong>
            </div>
            <div className={styles.barTrack}>
              <span
                className={styles.barFill}
                style={{ width: `${pct}%`, background: row.color ?? "var(--studio-green)" }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
