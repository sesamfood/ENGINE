"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useAction } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { ChevronDownIcon, ChevronRightIcon, InfoIcon, SettingsIcon, TriangleAlertIcon } from "lucide-react";
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from "recharts";
import { RowsSkeleton } from "@/components/page-skeletons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/convex/_generated/api";
import { weekdayOf } from "@/lib/bank-days";
import { addDays, daysBetween } from "@/lib/date";
import { getUserErrorMessage } from "@/lib/user-errors";
import { useMoney } from "./amounts";

type Result = NonNullable<FunctionReturnType<typeof api.cashForecast.getForecast>>;
type Day = Result["forecast"]["days"][number];

const weekdayFormatter = new Intl.DateTimeFormat("da-DK", { weekday: "short", timeZone: "UTC" });
const wholeFormatter = new Intl.NumberFormat("da-DK", { maximumFractionDigits: 0 });
const compactFormatter = new Intl.NumberFormat("da-DK", { notation: "compact", maximumFractionDigits: 1 });
const formatDay = (date: string) => `${weekdayFormatter.format(new Date(`${date}T00:00:00Z`))} ${Number(date.slice(8))}/${Number(date.slice(5, 7))}`;
const whole = (minor: number) => wholeFormatter.format(minor / 100);
const VISIBLE_WARNINGS = 3;

const mondayOf = (date: string) => addDays(date, -((weekdayOf(date) + 6) % 7));

function weekNumber(monday: string) {
  const thursday = addDays(monday, 3);
  return Math.floor(daysBetween(`${thursday.slice(0, 4)}-01-01`, thursday) / 7) + 1;
}

function groupByWeek(days: Day[]) {
  const weeks = new Map<string, Day[]>();
  for (const day of days) {
    const monday = mondayOf(day.date);
    weeks.set(monday, [...weeks.get(monday) ?? [], day]);
  }
  return [...weeks].map(([monday, weekDays]) => ({
    monday,
    days: weekDays,
    inflow: weekDays.reduce((sum, day) => sum + day.inflow, 0),
    outflow: weekDays.reduce((sum, day) => sum + day.outflow, 0),
  }));
}

function Warnings({ warnings }: { warnings: Result["forecast"]["warnings"] }) {
  const [showAll, setShowAll] = useState(false);
  if (!warnings.length) return null;
  const sorted = [...warnings].sort((a, b) => Number(a.level === "info") - Number(b.level === "info"));
  const visible = showAll ? sorted : sorted.slice(0, VISIBLE_WARNINGS);
  const important = warnings.filter((warning) => warning.level === "warning").length;
  return (
    <Alert role="status">
      {important ? <TriangleAlertIcon /> : <InfoIcon />}
      <AlertTitle>{important ? `${important} forhold gør prognosen usikker` : "Bemærk"}</AlertTitle>
      <AlertDescription>
        <ul className="mt-1 flex list-disc flex-col gap-1 pl-4">
          {visible.map((warning) => <li key={warning.text}>{warning.text}</li>)}
        </ul>
        {sorted.length > VISIBLE_WARNINGS ? (
          <Button variant="outline" size="sm" className="mt-2" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
            {showAll ? "Vis færre" : `Vis alle ${sorted.length}`}
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

/** Round axis values that include zero and cover every amount. */
function amountTicks(values: number[]) {
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const rough = Math.max(max - min, 100) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find((factor) => factor * magnitude >= rough)! * magnitude;
  const ticks: number[] = [];
  for (let index = Math.floor(min / step); index <= Math.ceil(max / step); index += 1) ticks.push(index * step);
  return ticks;
}

const chartConfig = {
  balance: { label: "Saldo", color: "var(--chart-1)" },
  inflow: { label: "Ind", color: "var(--success)" },
  outflow: { label: "Ud", color: "var(--destructive)" },
} satisfies ChartConfig;

function ForecastChart({ result }: { result: Result }) {
  const money = useMoney(result.currency, 0);
  const { days, lowest } = result.forecast;
  const hasBalance = lowest !== null;
  const limit = hasBalance && result.creditLimit !== null ? 0 - result.creditLimit : null;
  const ticks = amountTicks([limit ?? 0, ...days.flatMap((day) => day.balance === null ? [day.inflow, day.outflow] : [day.balance])]);
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{hasBalance ? "Saldo dag for dag" : "Ind- og udbetalinger dag for dag"}</CardTitle>
        <CardDescription>
          {hasBalance ? limit === null ? "Saldoen ved dagens slutning." : "Saldoen ved dagens slutning. Den stiplede linje er kreditgrænsen." : "Indtast banksaldoen for at se saldoen."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ChartContainer config={chartConfig} className="aspect-auto h-64 w-full">
          <ComposedChart accessibilityLayer data={days} margin={{ left: 0, right: 12, top: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24}
              tickFormatter={(date: string) => `${Number(date.slice(8))}/${Number(date.slice(5, 7))}`} />
            <YAxis tickLine={false} axisLine={false} width={64}
              domain={[ticks[0], ticks.at(-1)!]} ticks={ticks}
              tickFormatter={(value: number) => compactFormatter.format(value / 100)} />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  labelFormatter={(_, payload) => payload?.[0]?.payload?.date ? formatDay(payload[0].payload.date) : ""}
                  formatter={(value, name) => (
                    <div className="flex w-full justify-between gap-4">
                      <span className="text-muted-foreground">{chartConfig[name as keyof typeof chartConfig]?.label ?? name}</span>
                      <span className="font-medium tabular-nums">{money(Number(value))}</span>
                    </div>
                  )}
                />
              }
            />
            {hasBalance ? <ReferenceLine y={0} stroke="var(--border)" /> : null}
            {limit !== null ? <ReferenceLine y={limit} stroke="var(--destructive)" strokeDasharray="6 4" strokeWidth={1.5} /> : null}
            {hasBalance
              ? <Line dataKey="balance" type="linear" stroke="var(--color-balance)" strokeWidth={2.5} dot={false} isAnimationActive={false} />
              : [
                <Bar key="inflow" dataKey="inflow" fill="var(--color-inflow)" radius={3} isAnimationActive={false} />,
                <Bar key="outflow" dataKey="outflow" fill="var(--color-outflow)" radius={3} isAnimationActive={false} />,
              ]}
          </ComposedChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

function Movements({ day, locationNames }: { day: Day; locationNames: ReadonlyMap<string, string> }) {
  return (
    <ul className="flex flex-col divide-y">
      {day.movements.map((movement, index) => (
        <li key={index} className="flex items-start justify-between gap-3 py-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium wrap-anywhere">{movement.label}</span>
              {movement.estimate ? <Badge variant="outline">Skøn</Badge> : null}
            </div>
            <p className="text-sm text-muted-foreground wrap-anywhere">
              {[movement.locationId ? locationNames.get(movement.locationId) : null, movement.source, movement.detail].filter(Boolean).join(" · ")}
            </p>
          </div>
          <span className="shrink-0 tabular-nums">{whole(movement.amount)}</span>
        </li>
      ))}
    </ul>
  );
}

function ForecastTable({ result }: { result: Result }) {
  const [openDates, setOpenDates] = useState<ReadonlySet<string>>(new Set());
  const locationNames = new Map<string, string>(result.locations.map((location) => [location.id, location.name]));
  const toggle = (date: string) => setOpenDates((current) => {
    const next = new Set(current);
    if (!next.delete(date)) next.add(date);
    return next;
  });
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Dag for dag</CardTitle>
        <CardDescription>Beløb i {result.currency}. Tryk på en dag for at se posterne og deres kilde.</CardDescription>
      </CardHeader>
      <CardContent>
        <Table appearance="phoneDense">
          <TableHeader><TableRow>
            <TableHead>Dag</TableHead>
            <TableHead className="text-right">Ind</TableHead>
            <TableHead className="text-right">Ud</TableHead>
            <TableHead className="text-right">Saldo</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {groupByWeek(result.forecast.days).map(({ monday, days, inflow, outflow }) => (
              <Fragment key={monday}>
                {days.map((day) => {
                  const open = openDates.has(day.date);
                  const label = day.date === result.today ? "I dag" : formatDay(day.date);
                  const over = day.balance !== null && result.creditLimit !== null && day.balance < -result.creditLimit;
                  return (
                    <Fragment key={day.date}>
                      <TableRow>
                        <TableCell>
                          {day.movements.length ? (
                            <Button variant="ghost" appearance="flush" aria-expanded={open} aria-controls={`cash-day-${day.date}`} onClick={() => toggle(day.date)}>
                              {open ? <ChevronDownIcon data-icon="inline-start" /> : <ChevronRightIcon data-icon="inline-start" />}{label}
                            </Button>
                          ) : <span className="flex h-11 items-center pl-6 text-muted-foreground">{label}</span>}
                        </TableCell>
                        <TableCell appearance="numeric" className="text-right">{day.inflow ? whole(day.inflow) : "–"}</TableCell>
                        <TableCell appearance="numeric" className="text-right">{day.outflow ? whole(-day.outflow) : "–"}</TableCell>
                        <TableCell appearance="total" className="text-right">
                          {day.balance === null ? "–" : <span className={over ? "text-destructive" : undefined}>{whole(day.balance)}</span>}
                        </TableCell>
                      </TableRow>
                      {open ? (
                        <TableRow id={`cash-day-${day.date}`}>
                          <TableCell colSpan={4} className="whitespace-normal"><Movements day={day} locationNames={locationNames} /></TableCell>
                        </TableRow>
                      ) : null}
                    </Fragment>
                  );
                })}
                <TableRow appearance="section">
                  <TableCell appearance="heading">Uge {weekNumber(monday)}</TableCell>
                  <TableCell appearance="total" className="text-right">{inflow ? whole(inflow) : "–"}</TableCell>
                  <TableCell appearance="total" className="text-right">{outflow ? whole(-outflow) : "–"}</TableCell>
                  <TableCell appearance="total" className="text-right">{days.at(-1)!.balance === null ? "–" : whole(days.at(-1)!.balance!)}</TableCell>
                </TableRow>
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function balanceAge(enteredOn: string, today: string) {
  const days = daysBetween(enteredOn, today);
  return days <= 0 ? null : days === 1 ? "1 dag gammel" : `${days} dage gammel`;
}

export function CashForecastOverview({ organizationId, version, currency, today, balance, balanceAction, balanceNote }: {
  organizationId: string;
  /** Changes when the user asks for fresh data. */
  version: number;
  currency: string;
  today: string | undefined;
  balance: { amount: number; enteredAt: number; enteredOn: string; entered: string } | null;
  balanceAction: ReactNode;
  balanceNote: ReactNode;
}) {
  const money = useMoney(currency, 0);
  const cachedStatus = useQuery(api.cashForecast.getStatus, {});
  // The cache may still hold the previous organization.
  const status = cachedStatus?.organizationId === organizationId ? cachedStatus : undefined;
  const getForecast = useAction(api.cashForecast.getForecast);
  const settingsUpdatedAt = status?.settingsUpdatedAt ?? null;
  const key = `${version}:${settingsUpdatedAt}:${balance?.enteredAt ?? ""}`;
  const [loaded, setLoaded] = useState<{ key: string; result: Result | null | Error }>();
  const [last, setLast] = useState<Result | null>(null);
  const current = loaded?.key === key ? loaded.result : undefined;
  const result = current instanceof Error ? last : current ?? last;

  useEffect(() => {
    if (settingsUpdatedAt === null) return;
    let active = true;
    getForecast({}).then(
      (value) => { if (active) { setLoaded({ key, result: value }); setLast(value); } },
      (error: unknown) => { if (active) setLoaded({ key, result: new Error(getUserErrorMessage(error, "Likviditetsoverblikket kunne ikke beregnes. Prøv igen.")) }); },
    );
    return () => { active = false; };
  }, [getForecast, key, settingsUpdatedAt]);

  if (!status) return <RowsSkeleton rows={4} rowClassName="h-24" />;
  const age = balance && (result?.today ?? today) ? balanceAge(balance.enteredOn, (result?.today ?? today)!) : null;
  const loading = settingsUpdatedAt !== null && current === undefined;
  const lowest = result?.forecast.lowest ?? null;
  const headroom = result?.forecast.headroom ?? null;
  const pending = loading && !result ? <Spinner /> : null;

  return (
    <section aria-labelledby="cash-forecast-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="cash-forecast-title" className="text-xl font-semibold">Likviditetsoverblik</h2>
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            {loading ? <><Spinner />Beregner prognosen</> : "Prognose for banksaldoen i dag og de næste 28 dage"}
          </p>
        </div>
        {status.canManage ? (
          <Button variant="outline" nativeButton={false} render={<Link href="/finance/settings" />}>
            <SettingsIcon data-icon="inline-start" />Likviditet
          </Button>
        ) : null}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Card size="sm" className="sm:col-span-2 xl:col-span-1">
          <CardHeader>
            <CardTitle className="flex h-11 items-center">Banksaldo i dag</CardTitle>
            <CardAction>{balanceAction}</CardAction>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{balance ? money(balance.amount) : "Ikke indtastet"}</p>
            {balance ? (
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                Indtastet {balance.entered}{age ? <Badge variant="outline" appearance="warning">{age}</Badge> : null}
              </div>
            ) : null}
            {balanceNote}
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader><CardTitle className="flex h-11 items-center">Laveste saldo</CardTitle></CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{pending ?? (lowest ? money(lowest.balance) : "–")}</p>
            <p className="text-sm text-muted-foreground">
              {lowest ? lowest.date === result?.today ? "I dag" : formatDay(lowest.date) : pending ? null : "Kræver en indtastet banksaldo og gemte indstillinger"}
            </p>
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardTitle appearance="compact" className="flex h-11 items-center">
              Luft til kreditgrænsen
              <HelpTooltip label="luft til kreditgrænsen" content="Den laveste saldo plus kreditgrænsen. Et negativt beløb betyder, at kreditgrænsen bliver overskredet." />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className={headroom !== null && headroom < 0 ? "text-2xl font-semibold text-destructive tabular-nums" : "text-2xl font-semibold tabular-nums"}>
              {pending ?? (headroom === null ? "–" : money(headroom))}
            </p>
            <p className="text-sm text-muted-foreground">
              {result && result.creditLimit !== null
                ? `${headroom !== null && headroom < 0 ? "Overskredet. " : ""}Kreditgrænse ${money(result.creditLimit)}`
                : pending ? null : "Kreditgrænsen er ikke angivet"}
            </p>
          </CardContent>
        </Card>
      </div>
      {settingsUpdatedAt === null ? (
        <Empty appearance="outlined">
          <EmptyHeader>
            <EmptyTitle>Likviditetsoverblikket er ikke sat op</EmptyTitle>
            <EmptyDescription>
              {status.canManage
                ? "Angiv kreditgrænse, udbetalinger, varekøb, løn, moms og faste udgifter for at beregne prognosen."
                : "En bruger med adgang til likviditetsindstillingerne skal sætte det op."}
            </EmptyDescription>
          </EmptyHeader>
          {status.canManage ? (
            <EmptyContent><Button nativeButton={false} render={<Link href="/finance/settings" />}>Sæt likviditet op</Button></EmptyContent>
          ) : null}
        </Empty>
      ) : null}
      {current instanceof Error ? (
        <Alert variant="destructive">
          <AlertTitle>Prognosen kunne ikke beregnes</AlertTitle>
          <AlertDescription>{current.message}{result ? " Den seneste prognose vises stadig." : ""}</AlertDescription>
        </Alert>
      ) : null}
      {result && settingsUpdatedAt !== null ? (
        <>
          <Warnings warnings={result.forecast.warnings} />
          <ForecastChart result={result} />
          <ForecastTable result={result} />
        </>
      ) : loading ? <RowsSkeleton rows={6} rowClassName="h-14" /> : null}
    </section>
  );
}
