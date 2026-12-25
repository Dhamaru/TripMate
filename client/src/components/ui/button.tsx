import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

// Looks live in index.css (.btn). One `default` per screen: it's the red one.
const buttonVariants = cva("btn", {
  variants: {
    variant: {
      default: "btn-main",
      destructive: "btn-main",
      outline: "",
      secondary: "",
      ghost: "btn-ghost",
      link: "btn-ghost link",
    },
    size: {
      default: "",
      sm: "btn-sm",
      lg: "min-h-14",
      icon: "btn-icon",
    },
  },
  defaultVariants: {
    variant: "default",
    size: "default",
  },
});

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
