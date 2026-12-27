import type { InputHTMLAttributes } from "react";
import { cn } from "../utils.ts";

export interface RangeSliderProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange"> {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
}

/**
 * Custom range slider aligned with the Oryven dark/accent design system.
 * Uses a visually-styled track/thumb backed by a native `<input type="range">`
 * for full keyboard (Arrow, PageUp/Down, Home/End) and screen reader accessibility.
 */
export function RangeSlider({
  className,
  value,
  min = 0,
  max = 100,
  step = 1,
  disabled,
  onChange,
  ...props
}: RangeSliderProps) {
  const safeRange = max > min ? max - min : 1;
  const pct = Math.max(0, Math.min(100, ((value - min) / safeRange) * 100));

  return (
    <div
      className={cn(
        "relative flex h-6 flex-1 items-center select-none",
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none h-1.5 w-full overflow-hidden rounded-full bg-ink/[0.14]"
      >
        <div
          className="h-full rounded-full bg-accent-solid transition-[width] duration-75"
          style={{ width: `${pct}%` }}
        />
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-canvas bg-accent-solid shadow-sm transition-transform duration-75"
        style={{ left: `${pct}%` }}
      />
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 focus-visible:outline-none disabled:cursor-not-allowed"
        {...props}
      />
    </div>
  );
}
