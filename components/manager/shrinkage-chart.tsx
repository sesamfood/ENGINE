"use client";

import { memo } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";

const chartConfig = {
  shortage: { label: "Svind", color: "var(--destructive)" },
  surplus: { label: "Overskud", color: "var(--success)" },
} satisfies ChartConfig;

export type ShrinkageChartPoint = {
  label: string;
  shortage: number;
  surplus: number;
};

export const ShrinkageChart = memo(function ShrinkageChart({
  data,
  showLegend = false,
  allowDecimals,
  className,
}: {
  data: ShrinkageChartPoint[];
  showLegend?: boolean;
  allowDecimals?: boolean;
  className?: string;
}) {
  return (
    <ChartContainer config={chartConfig} className={className}>
      <BarChart accessibilityLayer data={data} margin={{ left: -16, right: 8 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
        <YAxis allowDecimals={allowDecimals} tickLine={false} axisLine={false} width={40} />
        <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
        {showLegend ? <ChartLegend content={<ChartLegendContent />} /> : null}
        <Bar dataKey="shortage" stackId="a" fill="var(--color-shortage)" />
        <Bar dataKey="surplus" stackId="a" fill="var(--color-surplus)" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ChartContainer>
  );
});
