import type { ChatAction } from "@mnemo/core";
import { Slash } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { t } from "@/i18n";

const ACTIONS = {
  cards: "make-flashcards",
  mindmap: "make-mindmap",
  vocab: "make-vocab",
  quiz: "make-quiz",
  explain: "explain-mistake",
} as const satisfies Record<string, ChatAction>;

interface SlashActionsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
  onSelect: (action: ChatAction) => void;
}

export function SlashActions({
  open,
  onOpenChange,
  onCloseAutoFocus,
  onSelect,
}: SlashActionsProps) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          className="pointer-coarse:size-11"
          aria-label={t("chat.slashActions")}
          title={t("chat.slashActions")}
        >
          <Slash />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        className="w-64 max-w-(--radix-popover-content-available-width) p-0"
        aria-label={t("chat.slashActions")}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <Command label={t("chat.searchActions")} loop>
          <CommandInput placeholder={t("chat.searchActions")} />
          <CommandList className="p-1">
            <CommandEmpty>{t("chat.noActions")}</CommandEmpty>
            {Object.entries(ACTIONS).map(([shortcut, action]) => (
              <CommandItem
                key={shortcut}
                value={`/${shortcut}`}
                keywords={[t(`action.${action}`)]}
                onSelect={() => onSelect(action)}
                className="pointer-coarse:min-h-11"
              >
                {t(`action.${action}`)}
                <span className="ml-auto font-mono text-xs text-muted-foreground">/{shortcut}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
