"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Icon, type IconName } from "./icons";

export function Spinner({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cn("inline-block animate-spin rounded-full border-2 border-current border-t-transparent", className)}
      style={{ width: size, height: size }}
      aria-label="Loading"
    />
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  dismissable = true,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  dismissable?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dismissable) onClose();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose, dismissable]);

  if (!open) return null;

  const widths = { sm: "max-w-sm", md: "max-w-lg", lg: "max-w-2xl", xl: "max-w-4xl" };

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center p-0 sm:items-center sm:p-6" role="dialog" aria-modal="true">
      <div
        className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px]"
        onClick={() => dismissable && onClose()}
        aria-hidden="true"
      />
      <div
        ref={ref}
        className={cn(
          "relative z-10 w-full animate-fade-in overflow-hidden rounded-t-2xl border pb-[env(safe-area-inset-bottom)] shadow-2xl sm:rounded-2xl sm:pb-0",
          widths[size],
        )}
        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
      >
        {(title || description) && (
          <div className="flex items-start justify-between gap-4 border-b px-4 py-3.5 sm:px-5 sm:py-4">
            <div>
              {title && <h2 className="text-base font-semibold">{title}</h2>}
              {description && <p className="mt-1 text-sm muted">{description}</p>}
            </div>
            {dismissable && (
              <button onClick={onClose} className="btn btn-ghost btn-sm -mr-1 -mt-1 p-1.5" aria-label="Close">
                <Icon name="x" size={18} />
              </button>
            )}
          </div>
        )}
        <div className="max-h-[75dvh] overflow-y-auto px-4 py-3.5 scrollbar-thin sm:max-h-[70vh] sm:px-5 sm:py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t px-4 py-3 sm:px-5 sm:py-3.5">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "primary",
  loading = false,
  onConfirm,
  onClose,
  children,
}: {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "danger";
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </button>
          <button
            className={cn("btn", tone === "danger" ? "btn-danger" : "btn-primary")}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading && <Spinner size={14} />}
            {confirmLabel}
          </button>
        </>
      }
    >
      {children}
    </Modal>
  );
}

export function Progress({
  value,
  max = 100,
  tone = "brand",
  className,
  height = 8,
}: {
  value: number;
  max?: number;
  tone?: "brand" | "success" | "warn" | "danger";
  className?: string;
  height?: number;
}) {
  const percent = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const colors: Record<string, string> = {
    brand: "var(--primary)",
    success: "var(--success)",
    warn: "var(--warn)",
    danger: "var(--danger)",
  };
  return (
    <div
      className={cn("w-full overflow-hidden rounded-full", className)}
      style={{ backgroundColor: "var(--surface-3)", height }}
      role="progressbar"
      aria-valuenow={Math.round(percent)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className="h-full rounded-full transition-all duration-500"
        style={{ width: `${percent}%`, backgroundColor: colors[tone] }}
      />
    </div>
  );
}

export function Stat({
  label,
  value,
  hint,
  icon,
  tone = "default",
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: IconName;
  tone?: "default" | "success" | "warn" | "danger" | "brand";
}) {
  const toneColor: Record<string, string> = {
    default: "var(--fg)",
    success: "var(--success)",
    warn: "var(--warn)",
    danger: "var(--danger)",
    brand: "var(--primary)",
  };
  return (
    <div className="card min-w-0 p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-[11px] font-bold uppercase tracking-wider muted">{label}</p>
        {icon && (
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg" style={{ backgroundColor: "var(--surface-2)", color: toneColor[tone] }}>
            <Icon name={icon} size={15} />
          </span>
        )}
      </div>
      <p className="mt-2 break-words text-2xl font-bold tabular" style={{ color: toneColor[tone] }}>
        {value}
      </p>
      {hint && <p className="mt-0.5 text-xs muted">{hint}</p>}
    </div>
  );
}

export function EmptyState({
  icon = "info",
  title,
  description,
  action,
}: {
  icon?: IconName;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-2xl" style={{ backgroundColor: "var(--surface-2)", color: "var(--muted)" }}>
        <Icon name={icon} size={22} />
      </span>
      <div>
        <h3 className="font-semibold">{title}</h3>
        {description && <p className="mx-auto mt-1 max-w-md text-sm muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: { id: T; label: ReactNode; icon?: IconName; badge?: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div
      className={cn("flex max-w-full gap-1 overflow-x-auto rounded-xl border p-1 scrollbar-thin", className)}
      style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-2)" }}
      role="tablist"
    >
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all",
              active ? "shadow-sm" : "muted hover:text-[var(--fg)]",
            )}
            style={
              active
                ? { backgroundColor: "var(--surface)", color: "var(--fg)" }
                : undefined
            }
          >
            {tab.icon && <Icon name={tab.icon} size={15} />}
            {tab.label}
            {tab.badge !== undefined && (
              <span className="rounded-full px-1.5 text-[10px] font-bold" style={{ backgroundColor: "var(--surface-3)" }}>
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  disabled,
  label,
  size = "md",
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  label?: string;
  size?: "sm" | "md";
}) {
  const dims = size === "sm" ? { w: 34, h: 20, knob: 14 } : { w: 42, h: 24, knob: 18 };
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("relative shrink-0 rounded-full transition-colors disabled:opacity-40", !checked && "border")}
      style={{
        width: dims.w,
        height: dims.h,
        backgroundColor: checked ? "var(--primary)" : "var(--surface-3)",
        borderColor: "var(--border-strong)",
      }}
    >
      <span
        className="absolute top-1/2 -translate-y-1/2 rounded-full bg-white shadow transition-all"
        style={{
          width: dims.knob,
          height: dims.knob,
          left: checked ? dims.w - dims.knob - 3 : 3,
        }}
      />
    </button>
  );
}

export function SectionHeader({
  title,
  subtitle,
  action,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {subtitle && <p className="mt-0.5 text-sm muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Notice({
  tone = "info",
  title,
  children,
  icon = "info",
}: {
  tone?: "info" | "warn" | "danger" | "success";
  title?: ReactNode;
  children?: ReactNode;
  icon?: IconName;
}) {
  const map = {
    info: { bg: "var(--info-soft)", fg: "var(--info)" },
    warn: { bg: "var(--warn-soft)", fg: "var(--warn)" },
    danger: { bg: "var(--danger-soft)", fg: "var(--danger)" },
    success: { bg: "var(--success-soft)", fg: "var(--success)" },
  }[tone];

  return (
    <div className="flex gap-3 rounded-xl border px-3.5 py-3 text-sm" style={{ backgroundColor: map.bg, borderColor: "color-mix(in srgb, " + map.fg + " 24%, transparent)" }}>
      <span className="mt-0.5 shrink-0" style={{ color: map.fg }}>
        <Icon name={icon} size={16} />
      </span>
      <div className="min-w-0 flex-1" style={{ color: "var(--fg-soft)" }}>
        {title && <p className="font-semibold" style={{ color: map.fg }}>{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function SubjectDot({ subject }: { subject: string }) {
  const color =
    subject === "Physics" ? "#4f46e5" : subject === "Chemistry" ? "#0d9488" : "#d97706";
  return <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: color }} />;
}
