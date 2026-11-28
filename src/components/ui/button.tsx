import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const button = cva(
  "inline-flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors disabled:opacity-50 disabled:pointer-events-none min-h-10 px-4 select-none",
  {
    variants: {
      variant: {
        primary: "bg-primary text-white hover:bg-primary-hover",
        outline: "border border-border bg-surface hover:bg-gray-50 text-foreground",
        ghost: "hover:bg-gray-100 text-foreground",
        danger: "bg-danger text-white hover:bg-red-700",
        soft: "bg-primary-soft text-primary hover:bg-orange-100",
      },
      size: { sm: "min-h-8 px-3 text-xs", md: "", icon: "min-h-10 w-10 px-0" },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

interface Props extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof button> {
  loading?: boolean;
}

export function Button({ className, variant, size, loading, children, disabled, ...rest }: Props) {
  return (
    <button className={cn(button({ variant, size }), className)} disabled={disabled || loading} {...rest}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}
