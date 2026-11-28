import {
  WORKSPACE_COLORS,
  type SubjectDto,
  type SubjectStructure,
  type WorkspaceColor,
} from "@mnemo/core";
import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { refreshSubjects, subjectGroups, updateSubjectStructure } from "@/hooks/use-subjects";
import { t } from "@/i18n";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { SUBJECT_ICONS } from "./icon-options";
import { SubjectIcon } from "./subject-icon";

export function SubjectForm({
  structure,
  onCreated,
  onCancel,
}: {
  structure: SubjectStructure;
  onCreated: (subject: SubjectDto) => void;
  onCancel?: () => void;
}) {
  const fieldId = useId();
  const [name, setName] = useState("");
  const [groupName, setGroupName] = useState("");
  const [selectedGroup, setSelectedGroup] = useState("");
  const [color, setColor] = useState<WorkspaceColor>("blue");
  const [icon, setIcon] = useState("book-open");
  const [iconSearch, searchIcons] = useState("");
  const groups = subjectGroups(structure);
  const creatingGroup = groups.length === 0;
  const groupId = groups.some(({ group }) => group.id === selectedGroup)
    ? selectedGroup
    : groups[0]?.group.id;
  const ready = Boolean(name.trim() && (groupId || groupName.trim()));
  const shownIcons = SUBJECT_ICONS.filter(({ label, id }) =>
    `${t(label)} ${id}`.toLowerCase().includes(iconSearch.trim().toLowerCase()),
  );

  const create = useMutation({
    mutationFn: async () => {
      let chosen = groupId;
      if (!chosen) {
        const next = await api<SubjectStructure>("POST", "/subject-groups", {
          name: groupName.trim(),
        });
        updateSubjectStructure(next);
        chosen = next.groups.at(-1)?.id;
        if (!chosen) throw new Error(t("subjects.createGroupError"));
        setSelectedGroup(chosen);
      }
      return api<SubjectDto>("POST", "/subjects", {
        name: name.trim(),
        groupId: chosen,
        color,
        icon,
      });
    },
    onSuccess: async (subject) => {
      await refreshSubjects();
      onCreated(subject);
    },
  });

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) create.mutate();
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor={`${fieldId}-group`}>
          {creatingGroup ? t("subjects.groupName") : t("subjects.group")}
        </Label>
        {creatingGroup ? (
          <Input
            id={`${fieldId}-group`}
            value={groupName}
            maxLength={80}
            placeholder={t("subjects.groupPlaceholder")}
            onChange={(event) => setGroupName(event.target.value)}
          />
        ) : (
          <select
            id={`${fieldId}-group`}
            className="min-h-10 rounded-md border bg-background px-3 text-sm"
            value={groupId ?? ""}
            onChange={(event) => setSelectedGroup(event.target.value)}
          >
            {groups.map(({ group, name }) => (
              <option key={group.id} value={group.id}>
                {name}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${fieldId}-name`}>{t("subjects.name")}</Label>
        <Input
          id={`${fieldId}-name`}
          value={name}
          maxLength={80}
          placeholder={t("subjects.namePlaceholder")}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">{t("subjects.color")}</legend>
        <div className="flex flex-wrap gap-1">
          {WORKSPACE_COLORS.map((value) => (
            <Button
              key={value}
              type="button"
              size="icon"
              variant="ghost"
              aria-label={value}
              aria-pressed={value === color}
              onClick={() => setColor(value)}
              className={cn("pointer-coarse:size-11", value === color && "ring-2 ring-ring")}
            >
              <SubjectIcon color={value} icon={icon} />
            </Button>
          ))}
        </div>
      </fieldset>
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">{t("subjects.icon")}</legend>
        <Input
          value={iconSearch}
          onChange={(event) => searchIcons(event.target.value)}
          aria-label={t("subjects.iconSearch")}
          placeholder={t("subjects.iconSearch")}
        />
        <div className="flex flex-wrap gap-1">
          {shownIcons.map(({ id, label }) => (
            <Button
              key={id}
              type="button"
              size="icon"
              variant="ghost"
              aria-label={t(label)}
              title={t(label)}
              aria-pressed={id === icon}
              onClick={() => setIcon(id)}
              className={cn("pointer-coarse:size-11", id === icon && "ring-2 ring-ring")}
            >
              <SubjectIcon color={color} icon={id} />
            </Button>
          ))}
        </div>
        {!shownIcons.length && (
          <p className="text-sm text-muted-foreground">{t("subjects.noIcons")}</p>
        )}
      </fieldset>
      {create.error && (
        <p role="alert" className="text-sm text-destructive">
          {create.error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        )}
        <Button type="submit" disabled={!ready || create.isPending}>
          {t("subjects.create")}
        </Button>
      </div>
    </form>
  );
}
