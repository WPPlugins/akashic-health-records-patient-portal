import * as React from "react"

import { cn } from "../../lib/utils"

// React 18 (this repo's version) does not auto-forward `ref` through a plain function component -
// forwardRef added deliberately ( S4e-2) so the campaign composer can read/set cursor
// position for its "insert login link" affordance. Purely additive: every existing caller that
// never passed a ref keeps working unchanged.
const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      data-slot="textarea"
      className={cn(
        "placeholder:text-muted-foreground flex field-sizing-content w-full transition-[color,box-shadow] disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
)
Textarea.displayName = "Textarea"

export { Textarea }
