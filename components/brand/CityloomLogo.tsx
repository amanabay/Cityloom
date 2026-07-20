type LogoVariant = "mark" | "lockup" | "full";

interface CityloomLogoProps {
  /** mark = icon only; lockup = mark + text; full = full SVG with wordmark */
  variant?: LogoVariant;
  /** Pixel size of the mark (height for lockup / full). Default 40. */
  size?: number;
  className?: string;
  /** Hide decorative “Urban Planning” under title in lockup */
  compact?: boolean;
  /** Kept for API parity with next/image call sites */
  priority?: boolean;
}

/**
 * Cityloom brand mark — four overlapping agent diamonds on blueprint ink.
 * Use `mark` for chrome / favicon-style spots; `lockup` for welcome headers.
 */
export default function CityloomLogo({
  variant = "mark",
  size = 40,
  className = "",
  compact = false,
}: CityloomLogoProps) {
  if (variant === "full") {
    const w = Math.round(size * (680 / 480));
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src="/cityloom_logo.svg"
        alt="Cityloom"
        width={w}
        height={size}
        className={className}
        draggable={false}
      />
    );
  }

  if (variant === "lockup") {
    return (
      <div className={`flex items-center gap-3 ${className}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/cityloom-mark.svg"
          alt=""
          width={size}
          height={size}
          className="shrink-0 rounded-[22%] shadow-lg ring-1 ring-white/10"
          draggable={false}
          aria-hidden
        />
        <div className="min-w-0 leading-none">
          <div className="font-display text-[1.65em] sm:text-[1.85em] font-bold uppercase tracking-[0.12em] text-foreground">
            Cityloom
          </div>
          {!compact && (
            <div className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.28em] text-muted">
              Urban planning
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/cityloom-mark.svg"
      alt="Cityloom"
      width={size}
      height={size}
      className={`rounded-[22%] shadow-md ring-1 ring-white/10 ${className}`}
      draggable={false}
    />
  );
}
