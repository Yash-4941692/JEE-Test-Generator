"use client";

import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LineElement,
  LinearScale,
  PointElement,
  RadialLinearScale,
  Tooltip,
  type ChartOptions,
  type ScriptableContext,
} from "chart.js";
import { Bar, Line } from "react-chartjs-2";
import { useTheme } from "./theme-provider";

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, Filler, Tooltip, Legend, RadialLinearScale);

const PALETTE = ["#4f46e5", "#0d9488", "#d97706", "#db2777", "#0284c7"];

function useChartTheme() {
  const { theme } = useTheme();
  const dark = theme === "dark";
  return {
    text: dark ? "#c7d2e5" : "#475569",
    grid: dark ? "rgba(148,163,184,0.16)" : "rgba(100,116,139,0.16)",
    tooltipBg: dark ? "#101728" : "#0f172a",
  };
}

export interface Series {
  label: string;
  data: number[];
  color?: string;
  fill?: boolean;
}

export function LineChart({
  labels,
  series,
  yMax,
  yLabel,
  height = 240,
}: {
  labels: string[];
  series: Series[];
  yMax?: number;
  yLabel?: string;
  height?: number;
}) {
  const t = useChartTheme();

  const data = {
    labels,
    datasets: series.map((s, i) => {
      const color = s.color ?? PALETTE[i % PALETTE.length];
      return {
        label: s.label,
        data: s.data,
        borderColor: color,
        backgroundColor: (ctx: ScriptableContext<"line">) => {
          const { chart } = ctx;
          const { ctx: c, chartArea } = chart;
          if (!chartArea) return `${color}22`;
          const gradient = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
          gradient.addColorStop(0, `${color}55`);
          gradient.addColorStop(1, `${color}00`);
          return gradient;
        },
        fill: s.fill ?? series.length === 1,
        tension: 0.35,
        borderWidth: 2.5,
        pointRadius: 3.5,
        pointHoverRadius: 5,
        pointBackgroundColor: color,
        pointBorderColor: "#fff",
        pointBorderWidth: 1.5,
      };
    }),
  };

  const options: ChartOptions<"line"> = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: {
        display: series.length > 1,
        labels: { color: t.text, boxWidth: 10, boxHeight: 10, usePointStyle: true, font: { size: 11 } },
      },
      tooltip: {
        backgroundColor: t.tooltipBg,
        padding: 10,
        cornerRadius: 8,
        titleFont: { size: 12 },
        bodyFont: { size: 12 },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { color: t.text, font: { size: 11 }, maxRotation: 0, autoSkipPadding: 12 },
        border: { display: false },
      },
      y: {
        beginAtZero: true,
        max: yMax,
        title: yLabel ? { display: true, text: yLabel, color: t.text, font: { size: 11 } } : undefined,
        grid: { color: t.grid },
        ticks: { color: t.text, font: { size: 11 }, precision: 0 },
        border: { display: false },
      },
    },
  };

  return (
    <div style={{ height }}>
      <Line data={data} options={options} />
    </div>
  );
}

export function BarChart({
  labels,
  series,
  height = 240,
  stacked = false,
  horizontal = false,
  yMax,
}: {
  labels: string[];
  series: Series[];
  height?: number;
  stacked?: boolean;
  horizontal?: boolean;
  yMax?: number;
}) {
  const t = useChartTheme();

  const data = {
    labels,
    datasets: series.map((s, i) => ({
      label: s.label,
      data: s.data,
      backgroundColor: s.color ?? PALETTE[i % PALETTE.length],
      borderRadius: 5,
      borderSkipped: false as const,
      barPercentage: 0.72,
      categoryPercentage: 0.8,
    })),
  };

  const options: ChartOptions<"bar"> = {
    responsive: true,
    maintainAspectRatio: false,
    indexAxis: horizontal ? "y" : "x",
    plugins: {
      legend: {
        display: series.length > 1,
        position: "bottom",
        labels: { color: t.text, boxWidth: 10, boxHeight: 10, usePointStyle: true, font: { size: 11 } },
      },
      tooltip: { backgroundColor: t.tooltipBg, padding: 10, cornerRadius: 8 },
    },
    scales: {
      x: {
        stacked,
        grid: { display: horizontal, color: t.grid },
        ticks: { color: t.text, font: { size: 11 }, maxRotation: 0, autoSkip: false },
        border: { display: false },
      },
      y: {
        stacked,
        beginAtZero: true,
        max: yMax,
        grid: { display: !horizontal, color: t.grid },
        ticks: { color: t.text, font: { size: 11 }, precision: 0 },
        border: { display: false },
      },
    },
  };

  return (
    <div style={{ height }}>
      <Bar data={data} options={options} />
    </div>
  );
}

export { PALETTE as CHART_PALETTE };
