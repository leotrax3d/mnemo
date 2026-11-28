import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { t, type MessageKey } from "@/i18n";
import { SHORTCUTS, type ShortcutDef } from "@/lib/shortcuts";
import { useBindings } from "@/stores/shortcuts";
import { useUiStore } from "@/stores/ui";
import { Kbd } from "./kbd";

const GROUPS: { id: ShortcutDef["group"]; label: MessageKey }[] = [
  { id: "general", label: "keys.groupGeneral" },
  { id: "navigation", label: "keys.groupNavigation" },
  { id: "canvas", label: "keys.groupCanvas" },
  { id: "review", label: "keys.groupReview" },
];

/** "?" cheat sheet with the current (possibly remapped) bindings. */
export function ShortcutsDialog() {
  const open = useUiStore((s) => s.shortcutsHelp);
  const setOpen = useUiStore((s) => s.setShortcutsHelp);
  const openSettings = useUiStore((s) => s.openSettings);
  const bindings = useBindings();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("keys.title")}</DialogTitle>
          <DialogDescription>{t("keys.intro")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 sm:grid-cols-2" data-testid="shortcuts-help">
          {GROUPS.map((g) => (
            <section key={g.id} className="space-y-2">
              <h3 className="text-xs font-medium text-muted-foreground">{t(g.label)}</h3>
              <dl className="space-y-1.5">
                {SHORTCUTS.filter((s) => s.group === g.id).map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-3 text-[13px]">
                    <dt>{t(s.label)}</dt>
                    <dd>
                      <Kbd binding={bindings[s.id]} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              setOpen(false);
              openSettings("keyboard");
            }}
          >
            {t("keys.customize")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
