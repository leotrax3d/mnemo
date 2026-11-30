import { useMutation, useQuery } from "@tanstack/react-query";
import { GRADES, type Grade, type PluginStatus, type PluginView } from "@mnemo/core";
import { Archive, Link, Puzzle, Upload } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ShareLinkDialog } from "@/components/renderers/share-link-dialog";
import { ArchiveExportDialog, ArchiveImportDialog } from "@/components/subjects/archive-dialogs";
import { t } from "@/i18n";
import { ApiError, api, queryClient } from "@/lib/api";
import { pluginObjectArchivePath } from "@/lib/archive";
import { useCanShareLinks } from "@/lib/use-auth-status";

const statusKey = ["plugins"] as const;
const permissionLabels = {
  filesystem: "Read text files inside this pluginâ€™s folder",
  network: "Make HTTPS requests from the Mnemo server, including to private hosts",
} as const;

function usePlugins() {
  return useQuery({ queryKey: statusKey, queryFn: () => api<PluginStatus[]>("GET", "/plugins") });
}

export function PluginsSettings() {
  const installed = usePlugins();
  const decision = useMutation({
    mutationFn: ({
      name,
      fingerprint,
      allowed,
    }: {
      name: string;
      fingerprint: string;
      allowed: boolean;
    }) => api("PUT", `/plugins/${encodeURIComponent(name)}/permission`, { fingerprint, allowed }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: statusKey }),
  });
  return (
    <section className="space-y-3">
      <h2 className="font-semibold">Installed plugins</h2>
      {installed.isPending && <p>Loading pluginsâ€¦</p>}
      {(installed.error ?? decision.error) && (
        <p role="alert">{(installed.error ?? decision.error)?.message}</p>
      )}
      {installed.data?.length === 0 && (
        <p>Install plugins in your data folder, then restart Mnemo.</p>
      )}
      {installed.data?.map(({ manifest, fingerprint, directory, status, error }) => (
        <article key={directory} className="space-y-2 rounded-lg border p-4">
          <h3 className="font-medium">
            {manifest?.name ?? directory} {manifest?.version}
          </h3>
          <p className="text-sm capitalize">
            {status === "pending" ? "Permission approval required" : status}
          </p>
          {error && (
            <p role="alert" className="text-sm break-words">
              {error}
            </p>
          )}
          {manifest && fingerprint && manifest.permissions.length > 0 && (
            <>
              <ul className="list-disc pl-5 text-sm">
                {manifest.permissions.map((permission) => (
                  <li key={permission}>{permissionLabels[permission]}</li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                {status !== "active" && (
                  <Button
                    disabled={decision.isPending}
                    onClick={() =>
                      decision.mutate({ name: manifest.name, fingerprint, allowed: true })
                    }
                  >
                    Approve permissions
                  </Button>
                )}
                {status !== "denied" && (
                  <Button
                    variant="outline"
                    disabled={decision.isPending}
                    onClick={() =>
                      decision.mutate({ name: manifest.name, fingerprint, allowed: false })
                    }
                  >
                    {status === "active" ? "Revoke permissions" : "Deny permissions"}
                  </Button>
                )}
              </div>
            </>
          )}
        </article>
      ))}
    </section>
  );
}

export function PluginObjectsButton({ workspace }: { workspace: string }) {
  const installed = usePlugins();
  const [open, setOpen] = React.useState(false);
  const active =
    installed.data?.flatMap(({ status, manifest, fingerprint }) =>
      status === "active" && manifest && fingerprint ? [{ name: manifest.name, fingerprint }] : [],
    ) ?? [];
  if (!active.length) return null;
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <Puzzle /> Plugin objects
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Plugin objects</DialogTitle>
            <DialogDescription>
              Open learning objects from installed plugins in this workspace.
            </DialogDescription>
          </DialogHeader>
          {open && <PluginLibrary key={workspace} workspace={workspace} plugins={active} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function PluginLibrary({
  workspace,
  plugins,
}: {
  workspace: string;
  plugins: { name: string; fingerprint: string }[];
}) {
  const [selection, setSelection] = React.useState("");
  const [objectId, setObject] = React.useState("");
  const plugin = plugins.find((item) => item.name === selection) ?? plugins[0];
  const path = `/workspaces/${encodeURIComponent(workspace)}/plugins/${encodeURIComponent(plugin?.name ?? "")}/objects`;
  const objects = useQuery({
    queryKey: [...statusKey, workspace, plugin?.name, "objects"],
    queryFn: () => api<{ id: string; title: string }[]>("GET", path),
    enabled: Boolean(plugin),
  });
  const object = objects.data?.find((item) => item.id === objectId);
  const [importing, setImporting] = React.useState(false);
  return (
    <div className="min-w-0 space-y-3">
      <Button variant="outline" size="sm" onClick={() => setImporting(true)}>
        <Upload />
        {t("archive.pluginImport")}
      </Button>
      {importing && (
        <ArchiveImportDialog
          subjectId={workspace}
          title={plugin?.name ?? ""}
          close={() => setImporting(false)}
          plugin={{
            onImported: () =>
              queryClient.invalidateQueries({ queryKey: [...statusKey, workspace] }),
          }}
        />
      )}
      <label className="flex items-center gap-2 text-sm">
        Plugin
        <select
          className="rounded border bg-background p-2"
          value={plugin?.name}
          onChange={(event) => {
            setSelection(event.target.value);
            setObject("");
          }}
        >
          {plugins.map(({ name }) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      {objects.error && <p role="alert">{objects.error.message}</p>}
      {objects.isPending && <p>Loading objectsâ€¦</p>}
      {objects.data?.length === 0 && (
        <p>No objects yet. Ask your agent to create one using this pluginâ€™s MCP tools.</p>
      )}
      <div className="flex flex-wrap gap-2">
        {objects.data?.map((item) => (
          <Button
            key={item.id}
            size="sm"
            variant={item.id === objectId ? "default" : "outline"}
            onClick={() => setObject(item.id)}
          >
            {item.title}
          </Button>
        ))}
      </div>
      {plugin && object && (
        <PluginObjectPane
          key={path + object.id + plugin.fingerprint}
          path={`${path}/${object.id}`}
          archivePath={pluginObjectArchivePath(workspace, plugin.name, object.id)}
          plugin={plugin.name}
          fingerprint={plugin.fingerprint}
        />
      )}
    </div>
  );
}

interface RenderResponse {
  title: string;
  state: unknown;
  tree: PluginView;
  review?: boolean;
  exporters?: string[];
}
type Renderer = React.ComponentType<{
  tree: PluginView;
  onAction: (action: string, fields: Record<string, string>) => void;
}>;

function PluginObjectPane({
  path,
  archivePath,
  plugin,
  fingerprint,
}: {
  path: string;
  archivePath: string;
  plugin: string;
  fingerprint: string;
}) {
  const module = useQuery({
    queryKey: [...statusKey, "module", plugin, fingerprint],
    queryFn: async () => {
      const url = `/api/plugins/${encodeURIComponent(plugin)}/renderer.mjs?v=${encodeURIComponent(fingerprint)}`;
      const imported = (await import(/* @vite-ignore */ url)) as {
        createRenderer(react: typeof React): Renderer;
      };
      return imported.createRenderer(React);
    },
    staleTime: Infinity,
  });
  const initial = useQuery({
    queryKey: [...statusKey, "render", path],
    queryFn: () => api<RenderResponse>("POST", `${path}/render`, {}),
  });
  const action = useMutation({
    mutationFn: (body: {
      state: unknown;
      action: string;
      fields: Record<string, string>;
      requestId: string;
    }) => api<RenderResponse>("POST", `${path}/render`, body),
    retry: (count, error) =>
      count < 1 && error instanceof ApiError && (error.status === 0 || error.status >= 500),
  });
  const [reviewing, setReviewing] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [sharing, setSharing] = React.useState(false);
  const shareTrigger = React.useRef<HTMLButtonElement>(null);
  const sharePath = useCanShareLinks()
    ? archivePath.replace(/archive\.mnemo$/, "share-links")
    : undefined;
  const Renderer = module.data;
  const current =
    action.data && action.submittedAt >= initial.dataUpdatedAt ? action.data : initial.data;
  return (
    <article className="min-w-0 space-y-4 border-t pt-4">
      {(module.error ?? initial.error ?? action.error) && (
        <p role="alert">{(module.error ?? initial.error ?? action.error)?.message}</p>
      )}
      {(module.isPending || initial.isPending) && <p>Loading rendererâ€¦</p>}
      {Renderer && current && (
        <>
          <h2 className="text-lg font-semibold">{current.title}</h2>
          <div className="flex flex-wrap gap-3 text-sm">
            {current.exporters?.map((format) => (
              <a key={format} className="underline" href={`/api${path}/export/${format}`}>
                Download {format}
              </a>
            ))}
            <Button variant="outline" size="sm" onClick={() => setExporting(true)}>
              <Archive />
              {t("archive.format")}
            </Button>
            {exporting && (
              <ArchiveExportDialog
                path={archivePath}
                title={current.title}
                close={() => setExporting(false)}
                plugin
              />
            )}
            {sharePath && (
              <>
                <Button
                  ref={shareTrigger}
                  variant="outline"
                  size="sm"
                  className="pointer-coarse:h-11"
                  onClick={() => setSharing(true)}
                >
                  <Link />
                  {t("share.title")}
                </Button>
                <ShareLinkDialog
                  key={sharePath}
                  path={sharePath}
                  open={sharing}
                  setOpen={setSharing}
                  restoreFocus={() => shareTrigger.current?.focus()}
                  plugin
                />
              </>
            )}
            {current.review && (
              <Button variant="outline" size="sm" onClick={() => setReviewing(!reviewing)}>
                {reviewing ? "Close review" : "Review due items"}
              </Button>
            )}
          </div>
          {reviewing ? (
            <PluginReview path={path} />
          ) : (
            <fieldset disabled={action.isPending}>
              <Renderer
                tree={current.tree}
                onAction={(name, fields) =>
                  action.mutate({
                    state: current.state,
                    action: name,
                    fields,
                    requestId: crypto.randomUUID(),
                  })
                }
              />
            </fieldset>
          )}
        </>
      )}
    </article>
  );
}

function PluginReview({ path }: { path: string }) {
  type Item = { id: string; prompt: string; answer: string };
  const key = [...statusKey, "review", path];
  const due = useQuery({ queryKey: key, queryFn: () => api<Item[]>("GET", `${path}/review`) });
  const item = due.data?.[0];
  const [revealed, setRevealed] = React.useState<string>();
  const grade = useMutation({
    mutationFn: (body: { itemId: string; grade: Grade }) => api("POST", `${path}/review`, body),
    onSuccess: async () => {
      setRevealed(undefined);
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });
  if (due.isPending) return <p>Loading review itemsâ€¦</p>;
  if (due.error) return <p role="alert">{due.error.message}</p>;
  if (!item) return <p>No items due.</p>;
  return (
    <div className="space-y-2">
      <p>{item.prompt}</p>
      {revealed === item.id ? (
        <>
          <p>{item.answer}</p>
          <div className="flex flex-wrap gap-2">
            {GRADES.map((value) => (
              <Button
                className="capitalize"
                key={value}
                disabled={grade.isPending}
                onClick={() => grade.mutate({ itemId: item.id, grade: value })}
              >
                {value}
              </Button>
            ))}
          </div>
        </>
      ) : (
        <Button onClick={() => setRevealed(item.id)}>Show answer</Button>
      )}
      {grade.error && <p role="alert">{grade.error.message}</p>}
    </div>
  );
}
