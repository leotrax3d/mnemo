import { bindingKeys } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";

/** A binding as key caps: "Ctrl K", "G then W". */
export function Kbd({ binding, className }: { binding: string; className?: string }) {
  const chords = bindingKeys(binding);
  return (
    <span
      className={cn("inline-flex items-center gap-1 text-[11px] text-muted-foreground", className)}
    >
      {chords.map((keys, i) => (
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <span className="px-0.5">then</span>}
          {keys.map((k) => (
            <kbd
              key={k}
              className="min-w-5 rounded border bg-muted px-1.5 py-0.5 text-center font-mono text-[11px] text-foreground"
            >
              {k}
            </kbd>
          ))}
        </span>
      ))}
    </span>
  );
}
