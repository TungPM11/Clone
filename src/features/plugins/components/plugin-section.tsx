import { cn } from "cn";
import type { ReactNode } from "react";
import { ItemGroup } from "@/components/ui/item";

/** A Plugins page section: heading (with an optional action) and content. */
export function PluginSection({
  id,
  title,
  action,
  hidden,
  children,
}: {
  id: string;
  title: string;
  action?: ReactNode;
  hidden?: boolean;
  children: ReactNode;
}) {
  const headingId = `${id}-heading`;
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      hidden={hidden}
      className="scroll-mt-16 space-y-3"
    >
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h2
          id={headingId}
          // Focus target when a dialog closes and its row is gone.
          tabIndex={-1}
          className="font-heading font-semibold text-base tracking-tight outline-none"
        >
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The rounded, bordered container holding a section's divided rows. */
export function PluginRowList({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("overflow-hidden rounded-xl border bg-card", className)}
      {...props}
    >
      <ItemGroup className="gap-0 divide-y">{children}</ItemGroup>
    </div>
  );
}
