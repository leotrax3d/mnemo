import type { LearningObject, ObjectType } from "@mnemo/core";
import { useMutation } from "@tanstack/react-query";
import { ImagePlus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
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
import { useActiveWorkspace } from "@/hooks/use-data";
import { t } from "@/i18n";
import { api, qk, queryClient } from "@/lib/api";
import {
  ASSET_ACCEPT,
  assetProblem,
  imageFromTransfer,
  uploadAsset,
  type AssetInfo,
} from "@/lib/assets";
import { CREATABLE_TYPES, emptyObjectBody } from "@/lib/new-object";
import { OBJECT_ICONS, typeLabel } from "@/lib/objects";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

/** "New …" dialog: an empty object of any type; image occlusion takes an image first. */
export function NewObjectDialog() {
  const request = useUiStore((s) => s.newObject);
  const close = useUiStore((s) => s.setNewObject);
  // The shell falls back to the first workspace when none is selected yet.
  const wsId = useActiveWorkspace().workspace?.id;
  return (
    <Dialog open={Boolean(request && wsId)} onOpenChange={(o) => !o && close(null)}>
      <DialogContent className="sm:max-w-md">
        {request && wsId && (
          <NewObjectForm
            key={`${wsId}:${request.type ?? ""}`}
            wsId={wsId}
            initialType={request.type ?? "deck"}
            onDone={() => close(null)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NewObjectForm({
  wsId,
  initialType,
  onDone,
}: {
  wsId: string;
  initialType: ObjectType;
  onDone: () => void;
}) {
  const [type, setType] = useState<ObjectType>(initialType);
  const [title, setTitle] = useState("");
  const [langFrom, setLangFrom] = useState("");
  const [langTo, setLangTo] = useState("");
  const [image, setImage] = useState<(AssetInfo & { preview: string }) | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const openObject = useUiStore((s) => s.openObject);

  const pick = async (file: File | null) => {
    if (!file) return;
    const problem = assetProblem(file);
    if (problem) {
      setImageError(problem);
      return;
    }
    setImageError(null);
    setUploading(true);
    try {
      const info = await uploadAsset(wsId, file);
      setImage({ ...info, preview: URL.createObjectURL(file) });
      if (!title) setTitle(file.name.replace(/\.[^.]+$/, "").slice(0, 120));
    } catch (e) {
      setImageError((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  // Paste an image anywhere while the dialog is open.
  useEffect(() => {
    if (type !== "image_occlusion") return;
    const onPaste = (e: ClipboardEvent) => {
      const file = imageFromTransfer(e.clipboardData);
      if (file) {
        e.preventDefault();
        void pick(file);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  const create = useMutation({
    mutationFn: () =>
      api<LearningObject>(
        "POST",
        `/workspaces/${wsId}/objects`,
        emptyObjectBody({
          type,
          title,
          langFrom,
          langTo,
          ...(image ? { image } : {}),
        }),
      ),
    onSuccess: async (obj) => {
      await queryClient.invalidateQueries({ queryKey: qk.objects(wsId) });
      openObject(wsId, obj.id);
      onDone();
    },
  });

  const needsImage = type === "image_occlusion" && !image;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim() && !needsImage) create.mutate();
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t("newObject.title")}</DialogTitle>
        <DialogDescription>{t("newObject.body")}</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label={t("newObject.type")}>
        {CREATABLE_TYPES.map((ty) => {
          const Icon = OBJECT_ICONS[ty];
          return (
            <button
              key={ty}
              type="button"
              role="radio"
              aria-checked={type === ty}
              onClick={() => setType(ty)}
              className={cn(
                "flex flex-col items-center gap-1 rounded-lg border px-1 py-2 text-[11px] leading-tight outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                type === ty
                  ? "border-foreground bg-accent text-foreground"
                  : "text-muted-foreground hover:bg-accent/60",
              )}
            >
              <Icon className="size-4" strokeWidth={1.75} aria-hidden />
              {typeLabel(ty)}
            </button>
          );
        })}
      </div>
      {type === "image_occlusion" && (
        <div
          className={cn(
            "flex min-h-32 flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-4 text-center text-[13px] text-muted-foreground",
            image && "p-2",
          )}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void pick(imageFromTransfer(e.dataTransfer));
          }}
          data-testid="image-drop"
        >
          {image ? (
            <img src={image.preview} alt="" className="max-h-48 rounded-md object-contain" />
          ) : (
            <>
              <ImagePlus className="size-5" aria-hidden />
              <span>{uploading ? t("newObject.uploading") : t("newObject.imageHint")}</span>
            </>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={uploading}
            onClick={() => fileInput.current?.click()}
          >
            {image ? t("newObject.otherImage") : t("newObject.chooseImage")}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept={ASSET_ACCEPT}
            className="hidden"
            aria-label={t("newObject.chooseImage")}
            onChange={(e) => void pick(e.target.files?.[0] ?? null)}
          />
          {imageError && (
            <p role="alert" className="text-red-600 dark:text-red-400">
              {imageError}
            </p>
          )}
        </div>
      )}
      <div className="grid gap-2">
        <Label htmlFor="new-title">{t("newObject.name")}</Label>
        <Input
          id="new-title"
          value={title}
          autoFocus
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      {type === "vocab" && (
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-2">
            <Label htmlFor="new-from">{t("newObject.langFrom")}</Label>
            <Input
              id="new-from"
              value={langFrom}
              placeholder="es"
              onChange={(e) => setLangFrom(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="new-to">{t("newObject.langTo")}</Label>
            <Input
              id="new-to"
              value={langTo}
              placeholder="en"
              onChange={(e) => setLangTo(e.target.value)}
            />
          </div>
        </div>
      )}
      {create.error && (
        <p role="alert" className="text-[13px] text-red-600 dark:text-red-400">
          {create.error.message}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={!title.trim() || needsImage || create.isPending}>
          {t("newObject.create")}
        </Button>
      </DialogFooter>
    </form>
  );
}
