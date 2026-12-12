import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

// Vendored shadcn skeleton re-skinned to LMCut's compact dark scale
// (ADR 0018): variants/sizes expressed in tokens. Unlayered legacy context
// rules (e.g. `.preview-transport button`) beat these utilities — delete them
// as call sites migrate.
const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-(--radius-control) border font-medium whitespace-nowrap transition-colors select-none outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        // Primary CTA (Export / Create / Add): brand red base, deepen on hover.
        default:
          "border-primary bg-primary text-white hover:border-(--brand-deep) hover:bg-(--brand-deep)",
        // The workhorse neutral action button.
        secondary:
          "border-border bg-secondary text-foreground hover:bg-accent",
        // Quiet bordered button for panel headers (corner notices).
        outline:
          "border-border bg-transparent text-muted-foreground hover:text-foreground",
        ghost:
          "border-transparent bg-transparent text-muted-foreground hover:bg-white/[0.06] hover:text-foreground",
        destructive:
          "border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20",
      },
      size: {
        // 4px 10px / body — the default action box.
        default: "px-2.5 py-1 text-[length:var(--font-size-body)] leading-[1.333333]",
        // Same box, caption size (copy rows, key chips toolbars).
        sm: "px-2.5 py-1 text-[length:var(--font-size-caption)]",
        // 2px 8px / caption — small panel-header buttons.
        xs: "px-2 py-px text-[length:var(--font-size-caption)]",
        // 6px 14px / body — dialog CTAs.
        lg: "px-3.5 py-1.5 text-[length:var(--font-size-body)] leading-[1.333333]",
        icon: "size-8",
        "icon-sm": "size-7",
        "icon-xs": "size-6",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "secondary",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
