// frontend/components/ui/Button.tsx
"use client";

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "danger-ghost";
export type ButtonSize = "sm" | "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** Text shown while loading (defaults to children). */
  loadingText?: ReactNode;
  fullWidth?: boolean;
  leftIcon?: ReactNode;
}

const base =
  "relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-xl font-bold " +
  "transition-[background-color,border-color,color,box-shadow,transform,filter] duration-150 ease-out " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background " +
  "active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 disabled:shadow-none";

const variants: Record<ButtonVariant, string> = {
  primary:
    "bg-primary text-on-primary shadow-[0_8px_20px_-6px_rgba(105,246,184,0.35)] hover:bg-primary-dim hover:shadow-[0_10px_24px_-6px_rgba(105,246,184,0.5)]",
  secondary:
    "border border-white/10 bg-surface-container-high text-on-surface hover:border-primary/40 hover:bg-surface-container-highest hover:text-primary",
  ghost: "text-on-surface-variant hover:bg-white/5 hover:text-on-surface",
  danger:
    "bg-error text-black shadow-[0_8px_20px_-6px_rgba(255,113,108,0.35)] hover:bg-error-dim hover:shadow-[0_10px_24px_-6px_rgba(255,113,108,0.5)]",
  "danger-ghost": "border border-error/40 text-error hover:border-error hover:bg-error/10"
};

const sizes: Record<ButtonSize, string> = {
  sm: "min-h-[36px] px-3 text-xs",
  md: "min-h-touch px-4 text-sm md:min-h-[40px]",
  lg: "min-h-[52px] px-6 text-base"
};

const Spinner = (): JSX.Element => (
  <span
    aria-hidden
    className="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent"
  />
);

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = "primary",
      size = "md",
      loading = false,
      loadingText,
      fullWidth = false,
      leftIcon,
      className = "",
      disabled,
      children,
      type = "button",
      ...rest
    },
    ref
  ): JSX.Element => (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={[base, variants[variant], sizes[size], fullWidth ? "w-full" : "", className].join(" ")}
      {...rest}
    >
      {loading ? <Spinner /> : leftIcon}
      <span>{loading && loadingText ? loadingText : children}</span>
    </button>
  )
);

Button.displayName = "Button";

export default Button;
