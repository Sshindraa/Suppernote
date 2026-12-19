'use client';

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import type { AnalyticsPoint } from './page';

function ChartCard({
  title,
  header,
  children,
}: {
  title: string;
  header?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <article className="h-full rounded-2xl border border-border bg-card p-4 lg:px-5">
      <header className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        {header}
      </header>
      {children}
    </article>
  );
}

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name?: string | number; value?: number | string; color?: string }>;
  label?: string | number;
}) {
  if (!active || !payload?.length) return null;

  // Recharts trie par nom par défaut, ce qui plaçait « Couverts » avant
  // « Réservations » dans la bulle alors que la légende suivait l'ordre
  // opérationnel. On garde le même ordre partout dans le cockpit.
  const orderedPayload = [...payload].sort((left, right) => {
    const order = (name?: string | number) => {
      if (name === 'Réservations') return 0;
      if (name === 'Couverts') return 1;
      return 2;
    };

    return order(left.name) - order(right.name);
  });

  return (
    <div className="dashboard-chart-tooltip max-w-[12rem] rounded-xl border border-border bg-popover px-3 py-2 shadow-xl">
      <p className="mb-1 text-xs font-bold text-popover-foreground">{label}</p>
      <div className="space-y-1">
        {orderedPayload.map((item, index) => (
          <p
            key={`${item.name ?? 'series'}-${index}`}
            className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
          >
            <span aria-hidden="true" className="text-xs" style={{ color: item.color }}>
              ●
            </span>
            <span>{item.name}</span>
            <span className="font-bold text-popover-foreground">
              {typeof item.value === 'number'
                ? item.value.toLocaleString('fr-FR')
                : (item.value ?? 0)}
            </span>
          </p>
        ))}
      </div>
    </div>
  );
}

export default function DashboardCharts({ analytics }: { analytics: AnalyticsPoint[] }) {
  const axisColor = 'hsl(var(--muted-foreground))';
  const gridColor = 'hsl(var(--border))';
  // Les deux séries restent neutres : la couleur ne porte ici aucun statut.
  const coversColor = 'hsl(var(--brand))';
  const reservationsColor = 'hsl(var(--foreground))';
  const peak = analytics.reduce<AnalyticsPoint | null>(
    (best, point) => (!best || point.covers > best.covers ? point : best),
    null,
  );

  return (
    <section>
      <ChartCard
        title="Réservations et couverts"
        header={
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
            {peak && peak.covers > 0 && (
              <span className="font-semibold text-foreground">
                Pic {peak.label} · {peak.covers} couverts
              </span>
            )}
            <div className="inline-flex items-center gap-2 text-xs text-muted-foreground">
              <span
                aria-hidden="true"
                className="w-4 border-t-2"
                style={{ borderColor: reservationsColor }}
              />
              <span>Réservations</span>
            </div>
            <div className="inline-flex items-center gap-2 text-xs text-muted-foreground">
              <span
                aria-hidden="true"
                className="w-4 border-t-2 border-dashed"
                style={{ borderColor: coversColor }}
              />
              <span>Couverts</span>
            </div>
          </div>
        }
      >
        <div className="h-48 min-h-0 xl:h-44">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
            <AreaChart data={analytics} margin={{ left: 0, right: 8, top: 10, bottom: 0 }}>
              <defs>
                <linearGradient id="reservationsGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={reservationsColor} stopOpacity={0.18} />
                  <stop offset="95%" stopColor={reservationsColor} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={gridColor} strokeDasharray="3 6" vertical={false} />
              <XAxis
                dataKey="label"
                stroke={axisColor}
                tick={{ fontSize: 12 }}
                tickLine={false}
                axisLine={false}
                tickMargin={10}
                minTickGap={20}
              />
              <YAxis
                stroke={axisColor}
                tick={{ fontSize: 12 }}
                tickLine={false}
                axisLine={false}
                tickMargin={6}
                width={34}
                allowDecimals={false}
              />
              <Tooltip
                content={<ChartTooltip />}
                cursor={{ stroke: gridColor, strokeDasharray: '4 4' }}
                itemSorter={(item) => (item.name === 'Réservations' ? 0 : 1)}
                allowEscapeViewBox={{ y: true }}
                offset={12}
                isAnimationActive={false}
                wrapperStyle={{ outline: 'none', pointerEvents: 'none', zIndex: 2 }}
              />
              <Area
                type="monotone"
                dataKey="reservations"
                name="Réservations"
                stroke={reservationsColor}
                fill="url(#reservationsGradient)"
                strokeWidth={2.25}
                activeDot={{
                  r: 4,
                  strokeWidth: 2,
                  stroke: reservationsColor,
                  fill: 'hsl(var(--card))',
                }}
              />
              <Area
                type="monotone"
                dataKey="covers"
                name="Couverts"
                stroke={coversColor}
                fill="none"
                strokeDasharray="5 4"
                strokeWidth={2.25}
                activeDot={{ r: 4, strokeWidth: 2, stroke: coversColor, fill: 'hsl(var(--card))' }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </ChartCard>
    </section>
  );
}
