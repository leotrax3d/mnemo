import type { WorkspaceDto } from "@mnemo/core";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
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
import { SubjectForm } from "@/components/subjects/subject-form";
import { useSubjectStructure } from "@/hooks/use-subjects";
import { t } from "@/i18n";
import { api, qk, queryClient } from "@/lib/api";
import { useUiStore } from "@/stores/ui";

export function NewWorkspaceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const subjects = useSubjectStructure();
  const setWorkspace = useUiStore((s) => s.setWorkspace);
  if (subjects.data === null)
    return <LegacyWorkspaceDialog open={open} onOpenChange={onOpenChange} />;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("subjects.new")}</DialogTitle>
          <DialogDescription>{t("subjects.newBody")}</DialogDescription>
        </DialogHeader>
        {subjects.data ? (
          <SubjectForm
            structure={subjects.data}
            onCancel={() => onOpenChange(false)}
            onCreated={(subject) => {
              setWorkspace(subject.id);
              onOpenChange(false);
            }}
          />
        ) : subjects.error ? (
          <p role="alert" className="text-sm text-destructive">
            {subjects.error.message}
          </p>
        ) : (
          <p role="status" className="text-sm">
            {t("subjects.loading")}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function LegacyWorkspaceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [name, setName] = useState("");
  const setWorkspace = useUiStore((s) => s.setWorkspace);
  const create = useMutation({
    mutationFn: (n: string) => api<WorkspaceDto>("POST", "/workspaces", { name: n }),
    onSuccess: async (ws) => {
      await queryClient.invalidateQueries({ queryKey: qk.workspaces });
      setWorkspace(ws.id);
      setName("");
      onOpenChange(false);
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) create.mutate(name.trim());
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("workspace.newTitle")}</DialogTitle>
            <DialogDescription>{t("workspace.newBody")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <label htmlFor="ws-name" className="text-[13px] font-medium">
              {t("workspace.name")}
            </label>
            <Input
              id="ws-name"
              value={name}
              autoFocus
              maxLength={80}
              placeholder={t("workspace.namePlaceholder")}
              onChange={(e) => setName(e.target.value)}
            />
            {create.error && (
              <p role="alert" className="text-[13px] text-red-600 dark:text-red-400">
                {create.error.message}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!name.trim() || create.isPending}>
              {t("workspace.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
