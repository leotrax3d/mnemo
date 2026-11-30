import { useMutation } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { t } from "@/i18n";
import { api, ApiError } from "@/lib/api";

const lifetimes = [
  ["15", "share.fifteenMinutes"],
  ["60", "share.oneHour"],
  ["1440", "share.oneDay"],
] as const;

interface ShareLink {
  id: string;
  url: string;
  expiresAt: string;
}

export function ShareLinkDialog({
  path,
  open,
  setOpen,
  restoreFocus,
  plugin = false,
}: {
  path: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  restoreFocus: () => void;
  /** Plugin data can't be inspected by Mnemo, so a plugin link needs explicit consent. */
  plugin?: boolean;
}) {
  const id = useId();
  const urlField = useRef<HTMLInputElement>(null);
  const [minutes, setMinutes] = useState("60");
  const [consented, setConsented] = useState(false);
  const [link, setLink] = useState<ShareLink>();
  const [feedback, setFeedback] = useState<"copied" | "copyFailed" | "revoked" | "expired">();
  const create = useMutation({
    mutationFn: () =>
      api<ShareLink>("POST", path, {
        expiresInMinutes: Number(minutes),
        ...(plugin ? { includeSourceMaterial: true } : {}),
      }),
    onSuccess: (created) => {
      setLink(created);
      setFeedback(undefined);
    },
  });
  const revoke = useMutation({
    mutationFn: async (linkId: string) => {
      try {
        await api("DELETE", `${path}/${encodeURIComponent(linkId)}`);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
      }
    },
    onSuccess: () => {
      setLink(undefined);
      setFeedback("revoked");
    },
  });

  useEffect(() => {
    if (!link) return;
    const timer = window.setTimeout(
      () => {
        setLink(undefined);
        setFeedback("expired");
      },
      Math.max(0, Date.parse(link.expiresAt) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [link]);

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setFeedback("copied");
    } catch {
      urlField.current?.focus();
      urlField.current?.select();
      setFeedback("copyFailed");
    }
  }

  const error = create.error ?? (link ? revoke.error : null);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("share.title")}</DialogTitle>
          <DialogDescription>{t("share.description")}</DialogDescription>
        </DialogHeader>
        {link ? (
          <div className="min-w-0 space-y-2">
            <Label htmlFor={`${id}-url`}>{t("share.url")}</Label>
            <Input id={`${id}-url`} ref={urlField} value={link.url} readOnly />
            <p className="text-sm text-muted-foreground">
              {t("share.expires", { date: new Date(link.expiresAt).toLocaleString() })}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <p id={`${id}-expiry`} className="text-sm font-medium">
              {t("share.expiry")}
            </p>
            <RadioGroup
              aria-labelledby={`${id}-expiry`}
              value={minutes}
              onValueChange={setMinutes}
              disabled={create.isPending}
              className="gap-0"
            >
              {lifetimes.map(([value, label]) => (
                <Label key={value} className="min-h-8 gap-2 pointer-coarse:min-h-11">
                  <RadioGroupItem value={value} />
                  {t(label)}
                </Label>
              ))}
            </RadioGroup>
            {plugin && (
              <div className="flex items-start gap-3 rounded-md border p-3">
                <Checkbox
                  id={`${id}-consent`}
                  checked={consented}
                  disabled={create.isPending}
                  onCheckedChange={(value) => setConsented(value === true)}
                />
                <Label htmlFor={`${id}-consent`}>{t("archive.pluginConsent")}</Label>
              </div>
            )}
          </div>
        )}
        {feedback && (
          <p role="status" className="text-sm text-muted-foreground">
            {t(`share.${feedback}`)}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error.message}
          </p>
        )}
        <DialogFooter>
          {link ? (
            <>
              <Button
                variant="outline"
                className="pointer-coarse:h-11"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(link.id)}
              >
                {t(revoke.isPending ? "share.revoking" : "share.revoke")}
              </Button>
              <Button
                className="pointer-coarse:h-11"
                disabled={revoke.isPending}
                onClick={() => void copy()}
              >
                <Copy />
                {t("share.copy")}
              </Button>
            </>
          ) : (
            <Button
              className="pointer-coarse:h-11"
              disabled={create.isPending || revoke.isPending || (plugin && !consented)}
              onClick={() => create.mutate()}
            >
              {t(create.isPending ? "share.creating" : "share.create")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
