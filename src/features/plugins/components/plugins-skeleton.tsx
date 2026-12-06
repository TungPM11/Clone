import { Skeleton } from "@/components/ui/skeleton";

const TABS = ["w-8", "w-24", "w-12", "w-20", "w-10", "w-36"];
const SECTIONS = [
  { id: "sk-integration", rows: ["w-1/3", "w-2/5", "w-1/4", "w-1/3", "w-2/5"] },
  { id: "sk-marketplace", rows: ["w-1/4", "w-1/3", "w-2/5"] },
];

export function PluginsSkeleton() {
  return (
    <div aria-busy="true" className="animate-delayed-reveal space-y-8">
      <span className="sr-only">Loading plugins</span>
      <div className="flex gap-2">
        {TABS.map((width) => (
          <Skeleton key={width} className={`h-6 ${width}`} />
        ))}
      </div>
      {SECTIONS.map(({ id, rows }) => (
        <div key={id} className="space-y-3">
          <Skeleton className="h-5 w-32" />
          <div className="divide-y rounded-xl border">
            {rows.map((width, index) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder rows
                key={index}
                className="flex items-center gap-3 px-4 py-3"
              >
                <Skeleton className="size-9 rounded-lg" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className={`h-3.5 ${width}`} />
                  <Skeleton className="h-3 w-1/2" />
                </div>
                <Skeleton className="h-6 w-16" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
