import * as React from "react";

/**
 * lucide's `parasol`, drawn here because `lucide-react@0.563.0` does not carry it yet. The geometry is
 * lucide's own (ISC). When lucide-react is next bumped, delete this and import the real one.
 */
export function Parasol({
  className,
  strokeWidth = 2,
  ...props
}: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path d="M12.5 11.134 18.196 21" />
      <path d="M20.425 5.299a10 10 0 0 0-16.941 9.78c.183.563.843.774 1.355.478L20.16 6.711c.512-.296.66-.973.264-1.413" />
      <path d="M21 21H3" />
    </svg>
  );
}
