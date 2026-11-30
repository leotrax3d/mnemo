import type { StructureEntry, SubjectDto, SubjectStructure } from "@mnemo/core";
import { useMutation } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  MoreHorizontal,
  Plus,
  SquarePen,
  X,
} from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useActiveWorkspace, useSessions } from "@/hooks/use-data";
import {
  refreshSubjects,
  subjectGroups,
  updateSubjectStructure,
  useSubjects,
} from "@/hooks/use-subjects";
import { t } from "@/i18n";
import { api } from "@/lib/api";
import { subjectArchivePath } from "@/lib/archive";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { SubjectIcon } from "./subject-icon";
import { ArchiveExportDialog, ArchiveImportDialog } from "./archive-dialogs";

interface Placement {
  parentId: string | null;
  index: number;
}
interface EntryLocation extends Placement {
  entry: StructureEntry;
}
const dragType = "application/x-mnemo-subject";

function locate(
  entries: readonly StructureEntry[],
  id: string,
  parentId: string | null = null,
): EntryLocation | undefined {
  for (const [index, entry] of entries.entries()) {
    if (entry.id === id) return { entry, parentId, index };
    if (entry.kind === "group") {
      const child = locate(entry.children, id, entry.id);
      if (child) return child;
    }
  }
  return undefined;
}

export function SubjectTree({
  structure,
  collapsed = false,
  large = false,
  onNavigate,
}: {
  structure: SubjectStructure;
  collapsed?: boolean;
  large?: boolean;
  onNavigate?: () => void;
}) {
  const subjects = useSubjects(true);
  const active = useActiveWorkspace().workspace?.id;
  const setWorkspace = useUiStore((s) => s.setWorkspace);
  const setSession = useUiStore((s) => s.setActiveSession);
  const setMobileTab = useUiStore((s) => s.setMobileTab);
  const [closedGroups, setClosedGroups] = useState<ReadonlySet<string>>(new Set());
  const [dragging, setDragging] = useState<string>();
  const dragSource = useRef<string | undefined>(undefined);
  const [editing, setEditing] = useState<string>();
  const [renamed, setRenamed] = useState("");
  const [newParent, setNewParent] = useState<string | null>();
  const [moveId, setMoveId] = useState<string>();
  const [archive, setArchive] = useState<{
    mode: "export" | "import";
    id: string;
    title: string;
  }>();
  const byId = new Map(subjects.data?.map((subject) => [subject.id, subject]));
  const moveSelection = moveId ? locate(structure.groups, moveId) : undefined;
  const mutation = useMutation({
    mutationFn: async ({ method, url, body }: { method: string; url: string; body?: unknown }) => {
      if (url.startsWith("/subjects/")) {
        await api(method, url, body);
        await refreshSubjects();
        return;
      }
      updateSubjectStructure(await api<SubjectStructure>(method, url, body));
    },
    onSuccess: () => {
      setEditing(undefined);
      setNewParent(undefined);
      setMoveId(undefined);
    },
    onError: (error) => toast.error(error.message),
  });

  const select = (id: string) => {
    setWorkspace(id);
    onNavigate?.();
  };
  const openChat = (id: string, session: string | null) => {
    setSession(id, session);
    if (large) setMobileTab("chat");
    select(id);
  };
  const startEdit = (id: string, name: string) => {
    setRenamed(name);
    setEditing(id);
  };
  const move = (id: string, destination: Placement) => {
    if (destination.parentId) {
      setClosedGroups(
        (groups) => new Set([...groups].filter((group) => group !== destination.parentId)),
      );
    }
    mutation.mutate({
      method: "POST",
      url: `/subject-structure/${id}/move`,
      body: destination,
    });
  };
  const allowDrop = (event: DragEvent) => {
    if (!dragSource.current) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  };
  const drop = (event: DragEvent, target: Placement) => {
    event.preventDefault();
    event.stopPropagation();
    const id = event.dataTransfer.getData(dragType);
    const source = id ? locate(structure.groups, id) : undefined;
    const activeDrag = dragSource.current;
    dragSource.current = undefined;
    setDragging(undefined);
    if (
      id !== activeDrag ||
      !source ||
      mutation.isPending ||
      (target.parentId === null && source.entry.kind === "subject")
    )
      return;
    const sameParent = target.parentId === source.parentId;
    const index = sameParent && source.index < target.index ? target.index - 1 : target.index;
    if (!sameParent || index !== source.index) move(id, { ...target, index });
  };
  const dropSlot = (parentId: string | null, index: number, end = false) =>
    dragging && (
      <div
        className={cn(
          "absolute inset-x-0 z-10 h-2 rounded hover:bg-ring",
          end ? "-bottom-1" : "-top-1",
        )}
        aria-hidden
        onDragOver={allowDrop}
        onDrop={(event) => drop(event, { parentId, index })}
      />
    );

  function entryList(entries: readonly StructureEntry[], parentId: string | null): React.ReactNode {
    return (
      <ul className="relative min-w-0 space-y-0.5">
        {entries.map((entry, index) => {
          const subject = entry.kind === "subject" ? byId.get(entry.id) : undefined;
          const name = entry.kind === "group" ? entry.name : subject?.name;
          if (!name) return null;
          const groupOpen = entry.kind === "group" && !closedGroups.has(entry.id);
          const selected = Boolean(subject && subject.id === active);
          return (
            <li key={entry.id} className="relative min-w-0">
              {dropSlot(parentId, index)}
              <div
                className={cn(
                  "group/entry flex min-w-0 items-center gap-0.5 rounded-md",
                  selected && "bg-sidebar-accent",
                  dragging === entry.id && "opacity-50",
                )}
                draggable={editing !== entry.id}
                onDragStart={(event) => {
                  event.stopPropagation();
                  dragSource.current = entry.id;
                  setDragging(entry.id);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData(dragType, entry.id);
                }}
                onDragEnd={() => {
                  dragSource.current = undefined;
                  setDragging(undefined);
                }}
                onDragOver={entry.kind === "group" ? allowDrop : undefined}
                onDrop={
                  entry.kind === "group"
                    ? (event) => drop(event, { parentId: entry.id, index: entry.children.length })
                    : undefined
                }
              >
                {editing === entry.id ? (
                  <form
                    className="flex min-w-0 flex-1 items-center gap-1"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (renamed.trim())
                        mutation.mutate({
                          method: "PATCH",
                          url: `/${entry.kind === "group" ? "subject-groups" : "subjects"}/${entry.id}`,
                          body: { name: renamed.trim() },
                        });
                    }}
                  >
                    <Input
                      className="h-8 min-w-0"
                      value={renamed}
                      autoFocus
                      maxLength={80}
                      aria-label={t("subjects.rename")}
                      onChange={(event) => setRenamed(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setEditing(undefined);
                      }}
                    />
                    <Button
                      type="submit"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={t("common.save")}
                      disabled={mutation.isPending || !renamed.trim()}
                    >
                      <Check />
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={t("common.cancel")}
                      onClick={() => setEditing(undefined)}
                    >
                      <X />
                    </Button>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      className={cn(
                        "flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left text-sm outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring",
                        large ? "min-h-11" : "h-8",
                        selected && "font-medium",
                      )}
                      aria-expanded={entry.kind === "group" ? groupOpen : undefined}
                      aria-current={selected || undefined}
                      onClick={() => {
                        if (entry.kind === "subject") select(entry.id);
                        else
                          setClosedGroups((groups) => {
                            const next = new Set(groups);
                            if (next.has(entry.id)) next.delete(entry.id);
                            else next.add(entry.id);
                            return next;
                          });
                      }}
                    >
                      {subject ? (
                        <SubjectIcon color={subject.color} icon={subject.icon} />
                      ) : (
                        <span
                          className="flex shrink-0 items-center gap-0.5 text-muted-foreground"
                          aria-hidden
                        >
                          {groupOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          <Folder size={15} />
                        </span>
                      )}
                      <span className="truncate">{name}</span>
                    </button>
                    {subject && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="pointer-coarse:size-11"
                        aria-label={t("subjects.newChat", { name })}
                        onClick={() => openChat(entry.id, null)}
                      >
                        <SquarePen />
                      </Button>
                    )}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="pointer-coarse:size-11"
                          aria-label={t("subjects.groupMenu", { name })}
                        >
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => startEdit(entry.id, name)}>
                          {t("subjects.rename")}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setMoveId(entry.id)}>
                          {t("subjects.move")}
                        </DropdownMenuItem>
                        {subject && (
                          <>
                            <DropdownMenuItem
                              onSelect={() =>
                                setArchive({ mode: "export", id: subject.id, title: subject.name })
                              }
                            >
                              {t("archive.exportSubject")}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() =>
                                setArchive({ mode: "import", id: subject.id, title: subject.name })
                              }
                            >
                              {t("archive.importSubject")}
                            </DropdownMenuItem>
                          </>
                        )}
                        {entry.kind === "group" && (
                          <>
                            <DropdownMenuItem onSelect={() => setNewParent(entry.id)}>
                              {t("subjects.newSubgroup")}
                            </DropdownMenuItem>
                            {entry.children.length === 0 && (
                              <DropdownMenuItem
                                variant="destructive"
                                onSelect={() =>
                                  mutation.mutate({
                                    method: "DELETE",
                                    url: `/subject-groups/${entry.id}`,
                                  })
                                }
                              >
                                {t("subjects.removeGroup")}
                              </DropdownMenuItem>
                            )}
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                )}
              </div>
              {entry.kind === "group" && groupOpen && (
                <div className="ml-2.5 border-l border-sidebar-border pl-1.5">
                  {entryList(entry.children, entry.id)}
                </div>
              )}
            </li>
          );
        })}
        {dragging && (
          <li className="absolute inset-x-0 bottom-0 h-0" aria-hidden>
            {dropSlot(parentId, entries.length, true)}
          </li>
        )}
      </ul>
    );
  }

  return (
    <nav
      aria-label={t("subjects.title")}
      className={cn("space-y-2 py-3", collapsed ? "px-2" : "px-3")}
    >
      {collapsed ? (
        <ul className="space-y-0.5">
          {subjects.data?.map((subject) => (
            <li key={subject.id}>
              <Button
                variant="ghost"
                size="icon"
                aria-label={subject.name}
                title={subject.name}
                aria-current={active === subject.id || undefined}
                onClick={() => select(subject.id)}
                className={cn(active === subject.id && "bg-sidebar-accent")}
              >
                <SubjectIcon color={subject.color} icon={subject.icon} />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 px-1.5">
            <h2 className="text-xs font-medium text-muted-foreground">{t("subjects.title")}</h2>
            <Button
              variant="ghost"
              size="icon-xs"
              className="pointer-coarse:size-11"
              aria-label={t("subjects.newGroup")}
              onClick={() => setNewParent(null)}
            >
              <Plus />
            </Button>
          </div>
          {subjects.isPending ? <Skeleton className="h-8 w-full" /> : null}
          {subjects.error && (
            <p role="alert" className="text-sm text-destructive">
              {subjects.error.message}
            </p>
          )}
          {!structure.groups.length && (
            <p className="px-1.5 text-sm text-muted-foreground">{t("subjects.empty")}</p>
          )}
          {entryList(structure.groups, null)}
          {active && (
            <RecentChats
              subject={byId.get(active)}
              onSelect={(session) => openChat(active, session)}
            />
          )}
        </>
      )}
      {archive?.mode === "export" && (
        <ArchiveExportDialog
          path={subjectArchivePath(archive.id)}
          title={archive.title}
          close={() => setArchive(undefined)}
          subject
        />
      )}
      {archive?.mode === "import" && (
        <ArchiveImportDialog
          subjectId={archive.id}
          title={archive.title}
          close={() => setArchive(undefined)}
        />
      )}
      {newParent !== undefined && (
        <GroupDialog
          parentId={newParent}
          pending={mutation.isPending}
          close={() => setNewParent(undefined)}
          create={(name) => {
            if (newParent)
              setClosedGroups((groups) => new Set([...groups].filter((id) => id !== newParent)));
            mutation.mutate({
              method: "POST",
              url: "/subject-groups",
              body: { name, parentId: newParent ?? undefined },
            });
          }}
        />
      )}
      {moveSelection && (
        <MoveDialog
          structure={structure}
          source={moveSelection}
          pending={mutation.isPending}
          name={
            moveSelection.entry.kind === "group"
              ? moveSelection.entry.name
              : (byId.get(moveSelection.entry.id)?.name ?? "")
          }
          close={() => setMoveId(undefined)}
          onMove={(destination) => move(moveSelection.entry.id, destination)}
        />
      )}
    </nav>
  );
}

function RecentChats({
  subject,
  onSelect,
}: {
  subject: SubjectDto | undefined;
  onSelect: (id: string) => void;
}) {
  const sessions = useSessions(subject?.id);
  const activeSession = useUiStore((state) =>
    subject ? state.activeSession[subject.id] : undefined,
  );
  if (!subject || !sessions.data?.length) return null;
  return (
    <section className="border-t border-sidebar-border px-1.5 pt-2">
      <h3 className="mb-1 text-xs font-medium text-muted-foreground">
        {t("subjects.recentChats")}
      </h3>
      <ul className="space-y-0.5">
        {sessions.data.slice(0, 5).map((session) => (
          <li key={session.id}>
            <button
              type="button"
              aria-current={session.id === activeSession || undefined}
              className={cn(
                "block min-h-8 w-full truncate rounded-md px-1.5 text-left text-sm hover:bg-sidebar-accent pointer-coarse:min-h-11",
                session.id === activeSession && "bg-sidebar-accent",
              )}
              onClick={() => onSelect(session.id)}
            >
              {session.title || t("chat.untitled")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function GroupDialog({
  parentId,
  pending,
  close,
  create,
}: {
  parentId: string | null;
  pending: boolean;
  close: () => void;
  create: (name: string) => void;
}) {
  const [name, setName] = useState("");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{parentId ? t("subjects.newSubgroup") : t("subjects.newGroup")}</DialogTitle>
          <DialogDescription className="sr-only">{t("subjects.groupName")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) create(name.trim());
          }}
        >
          <Label htmlFor="new-subject-group">{t("subjects.groupName")}</Label>
          <Input
            id="new-subject-group"
            autoFocus
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" className="justify-self-end" disabled={pending || !name.trim()}>
            {t("subjects.createGroup")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MoveDialog({
  structure,
  source,
  pending,
  name,
  close,
  onMove,
}: {
  structure: SubjectStructure;
  source: EntryLocation;
  name: string;
  pending: boolean;
  close: () => void;
  onMove: (placement: Placement) => void;
}) {
  const [parent, setParent] = useState(source.parentId ?? "");
  const [position, setPosition] = useState<number | null>(source.index);
  const groups = subjectGroups(structure).filter(
    ({ group }) =>
      group.id !== source.entry.id &&
      !(source.entry.kind === "group" && locate(source.entry.children, group.id)),
  );
  const siblings = parent
    ? (groups.find(({ group }) => group.id === parent)?.group.children ?? [])
    : structure.groups;
  const last = siblings.filter(({ id }) => id !== source.entry.id).length;
  const index = Math.min(position ?? last, last);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("subjects.moveEntry", { name })}</DialogTitle>
          <DialogDescription>{t("subjects.moveBody")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            onMove({ parentId: parent || null, index });
          }}
        >
          <Label htmlFor="subject-move-group">{t("subjects.group")}</Label>
          <select
            id="subject-move-group"
            value={parent}
            className="min-h-10 rounded-md border bg-background px-3 text-sm"
            onChange={(event) => {
              setParent(event.target.value);
              setPosition(null);
            }}
          >
            {source.entry.kind === "group" && <option value="">{t("subjects.moveRoot")}</option>}
            {groups.map(({ group, name }) => (
              <option key={group.id} value={group.id}>
                {name}
              </option>
            ))}
          </select>
          <Label htmlFor="subject-move-position">{t("subjects.position")}</Label>
          <select
            id="subject-move-position"
            value={index}
            className="min-h-10 rounded-md border bg-background px-3 text-sm"
            onChange={(event) => setPosition(Number(event.target.value))}
          >
            {Array.from({ length: last + 1 }, (_, value) => (
              <option key={value} value={value}>
                {value + 1}
              </option>
            ))}
          </select>
          <Button type="submit" className="justify-self-end" disabled={pending}>
            {t("subjects.move")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
