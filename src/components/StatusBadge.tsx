import { cn } from "@/lib/utils";

const STYLES: Record<string, string> = {
  draft: "bg-muted text-muted-foreground ring-border",
  processing: "bg-warning/15 text-warning-foreground ring-warning/40 dark:text-warning",
  coded: "bg-primary/10 text-primary ring-primary/25",
  reviewed: "bg-success/15 text-success ring-success/30",
  exported: "bg-secondary text-secondary-foreground ring-border",
};

/** Single status pill used by the dashboard, upload history and patient folders. */
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ring-1 ring-inset",
        STYLES[status] ?? STYLES["draft"],
        className,
      )}
    >
      {status === "processing" && (
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" aria-hidden="true" />
      )}
      {status}
    </span>
  );
}
