import type { SVGProps } from "react";

export const BRAND_NAME = "Fux your JEE";

/** The one drawing of the mark. Kept as plain path data so the favicon and the
 *  in-page lockup can never drift apart. */
const F_PATHS = ["M25.5 48V17.5", "M25.5 17.5h18.5", "M25.5 32.5h13"];

export function BrandMark({
  size = 36,
  className,
  ...props
}: { size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={BRAND_NAME}
      className={className}
      {...props}
    >
      <rect width="64" height="64" rx="15" fill="#4f46e5" />
      <g stroke="#ffffff" strokeWidth="8.5" strokeLinecap="round" fill="none">
        {F_PATHS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <circle cx="47" cy="47.2" r="5.2" fill="#fbbf24" />
    </svg>
  );
}

/** The wordmark: the name plus the amber full stop that the mark ends on. */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={className}>
      {BRAND_NAME}
      <span style={{ color: "#fbbf24" }}>.</span>
    </span>
  );
}

export function BrandLockup({
  size = 36,
  subtitle,
  className = "",
}: {
  size?: number;
  subtitle?: string;
  className?: string;
}) {
  return (
    <span className={`flex min-w-0 max-w-full items-center gap-2.5 ${className}`}>
      <BrandMark size={size} className="shrink-0" />
      <span className="min-w-0 leading-tight">
        <Wordmark className="block truncate text-sm font-bold tracking-tight" />
        {subtitle ? <span className="block truncate text-[11px] muted">{subtitle}</span> : null}
      </span>
    </span>
  );
}
