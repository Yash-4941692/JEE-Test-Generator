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
const DARK_PALETTE_MAP: Record<string, string> = {
  "#4f46e5": "#8b93ff",
  "#0d9488": "#2dd4bf",
  "#d97706": "#fbbf24",
  "#db2777": "#f472b6",
  "#0284c7": "#38bdf8",
  "#cbd5e1": "#475569",
};

function useChartTheme() {
  const { theme } = useTheme();
  const dark = theme === "dark";
  return {
    dark,
    text: dark ? "#d8e1f0" : "#475569",
    grid: dark ? "rgba(148,163,184,0.18)" : "rgba(100,116,139,0.16)",
    tooltipBg: dark ? "#151f38" : "#0f172a",
    tooltipBorder: dark ? "#2a3859" : "#1e293b",
    pointBorder: dark ? "#0f1629" : "#ffffff",
    resolveColor: (raw: string) => (dark ? (DARK_PALETTE_MAP[raw.toLowerCase()] ?? raw) : raw),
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
      const color = t.resolveColor(s.color ?? PALETTE[i % PALETTE.length]);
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
        pointBorderColor: t.pointBorder,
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
        borderColor: t.tooltipBorder,
        borderWidth: 1,
        titleColor: "#f1f5f9",
        bodyColor: "#e2e8f0",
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
      backgroundColor: t.resolveColor(s.color ?? PALETTE[i % PALETTE.length]),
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
      tooltip: {
        backgroundColor: t.tooltipBg,
        borderColor: t.tooltipBorder,
        borderWidth: 1,
        titleColor: "#f1f5f9",
        bodyColor: "#e2e8f0",
        padding: 10,
        cornerRadius: 8,
      },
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
