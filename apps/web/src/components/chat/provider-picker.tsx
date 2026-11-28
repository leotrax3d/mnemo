import type { ProviderId } from "@mnemo/core";
import { Check, ChevronDown, CircleAlert, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ChatTarget } from "@/hooks/use-chat-target";
import { useProviders } from "@/hooks/use-data";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

const DEFAULT = "__default__";

export function ProviderPicker({
  target,
  disabled,
  onPick,
  className,
}: {
  target: ChatTarget | null;
  disabled?: boolean;
  onPick: (provider: ProviderId, model: string | null) => void;
  className?: string;
}) {
  const { data, isLoading, error } = useProviders();
  const openSettings = useUiStore((s) => s.setSettingsOpen);
  const label = target?.status
    ? `${target.status.label}${target.model ? ` · ${target.model}` : ""}`
    : isLoading
      ? t("chat.providersLoading")
      : t("chat.noAgent");
  const status = target?.status;
  const availability = status?.available ? t("providers.ready") : t("providers.unavailable");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          className={cn("max-w-64 gap-1.5 font-normal pointer-coarse:h-11", className)}
          aria-label={
            status
              ? t("chat.pickerStatusLabel", { current: label, status: availability })
              : t("chat.pickerLabel", { current: label })
          }
        >
          {status?.available ? (
            <Check className="size-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden />
          ) : status ? (
            <CircleAlert className="size-3.5 text-muted-foreground" aria-hidden />
          ) : null}
          <span className="truncate">{label}</span>
          <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[70dvh] w-64 overflow-y-auto">
        {error && (
          <DropdownMenuLabel className="font-normal text-muted-foreground">
            {error.message}
          </DropdownMenuLabel>
        )}
        {data?.providers.map((p) => (
          <div key={p.id}>
            <DropdownMenuLabel className="flex items-center justify-between gap-2">
              <span>{p.label}</span>
              <span className="truncate text-xs font-normal text-muted-foreground">
                {p.available ? (p.version ?? "") : t("providers.unavailable")}
              </span>
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={target?.provider === p.id ? (target.model ?? DEFAULT) : ""}
              onValueChange={(v) => onPick(p.id, v === DEFAULT ? null : v)}
            >
              {(p.models.length ? p.models : [DEFAULT]).map((m) => (
                <DropdownMenuRadioItem
                  key={m}
                  value={m}
                  disabled={!p.available}
                  className="pointer-coarse:min-h-11"
                >
                  {m === DEFAULT ? t("chat.defaultModel") : m}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
          </div>
        ))}
        <DropdownMenuItem onSelect={() => openSettings(true)} className="pointer-coarse:min-h-11">
          <Settings />
          {t("chat.providerSettings")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
