import { syncAgentFiles } from "./agent-files.js";
import { loadOrCreateToken, writeApiInfo } from "./api-token.js";
import { buildApp } from "./app.js";
import { readConfig, resolveListen } from "./config.js";
import { createContext } from "./context.js";
import { AuthService } from "./remote/auth.js";
import { RemoteStore } from "./remote/settings.js";

const config = readConfig();
const ctx = await createContext({
  dataRoot: config.dataRoot,
  subjectLayout: process.env.MNEMO_SUBJECT_LAYOUT === "1",
  watch: { onError: (err) => app.log.warn({ err }, "file watcher error") },
});
const apiToken = loadOrCreateToken(ctx.dataRoot);
const remoteStore = new RemoteStore(ctx.dataRoot);
const auth = new AuthService({ db: ctx.db, store: remoteStore });
const listen = resolveListen(config, remoteStore.get());
// MNEMO_PASSWORD (Docker, headless servers) sets the remote access password at start.
const envPassword = process.env.MNEMO_PASSWORD;
if (envPassword && !(await auth.checkPassword(envPassword))) await auth.setPassword(envPassword);

const app = buildApp({
  ctx,
  logger: true,
  remote: listen.remote,
  apiToken,
  auth,
  listen: { host: listen.host, port: config.port },
  setup: { homeDir: config.homeDir, dataRootFromEnv: config.dataRootFromEnv, port: config.port },
  ...(config.webDir ? { webDir: config.webDir } : {}),
});
if (listen.remote) {
  app.log.info({ host: listen.host }, "remote access on: other devices must log in");
  if (!auth.passwordSet())
    app.log.warn(
      "remote access is on but no password is set: set one in Settings → Remote access on this machine, or start with MNEMO_PASSWORD",
    );
}

app.log.info(
  {
    dataRoot: ctx.dataRoot,
    workspaces: ctx.loadReport.workspaces,
    objects: ctx.loadReport.objects,
  },
  "data loaded",
);
for (const bad of ctx.loadReport.invalid) app.log.warn(bad, "skipped invalid file");
for (const ws of ctx.store.listWorkspaces()) {
  for (const o of syncAgentFiles(ctx.store.workspaceDir(ws.id), (err) =>
    app.log.warn({ err, workspace: ws.slug }, "agent files not written"),
  )) {
    if (o.action.startsWith("skipped")) app.log.info({ file: o.file }, `agent file ${o.action}`);
  }
}

// Token usage per agent turn and per ingest job (vision), so a run's cost is visible in the log.
ctx.bus.on((ev) => {
  if (ev.kind === "chat.turn" && ev.status === "idle") {
    const s = ctx.sessions.get(ev.sessionId);
    app.log.info(
      {
        workspace: ev.workspaceId,
        session: ev.sessionId,
        provider: s?.provider,
        model: s?.model ?? undefined,
        inputTokens: ev.usage?.input,
        outputTokens: ev.usage?.output,
      },
      "agent turn finished",
    );
  } else if (ev.kind === "ingest.job" && (ev.job.status === "done" || ev.job.status === "error")) {
    const j = ev.job;
    app.log.info(
      {
        workspace: j.workspaceId,
        job: j.id,
        kind: j.kind,
        status: j.status,
        sources: j.sources.map((s) => ({ id: s.id, chunks: s.chunks, chars: s.chars })),
        objects: j.objects.map((o) => ({ id: o.id, type: o.type, count: o.count })),
        visionInputTokens: j.usage?.input,
        visionOutputTokens: j.usage?.output,
        ...(j.error ? { error: j.error } : {}),
      },
      `ingest ${j.status}: ${j.name}`,
    );
  }
});

try {
  await app.listen({ host: listen.host, port: config.port });
  // Local tools (mnemo-mcp) always talk to loopback, also when Mnemo listens on all interfaces.
  const wildcard = listen.host === "0.0.0.0" || listen.host === "::";
  const bound = wildcard ? "127.0.0.1" : listen.host;
  const host = bound.includes(":") ? `[${bound}]` : bound;
  writeApiInfo(ctx.dataRoot, {
    url: `http://${host}:${config.port}`,
    token: apiToken,
    pid: process.pid,
  });
} catch (err) {
  app.log.error(err);
  await ctx.close();
  process.exit(1);
}

let dailyBackup: Promise<void> | undefined;
function checkDailyBackup(): void {
  if (dailyBackup) return;
  dailyBackup = Promise.resolve()
    .then(() => ctx.backups.createIfDue())
    .then((snapshot) => {
      if (snapshot) app.log.info({ backupId: snapshot.id }, "daily backup saved");
    })
    .catch((err: unknown) => app.log.warn({ err }, "daily backup failed"))
    .finally(() => {
      dailyBackup = undefined;
    });
}
checkDailyBackup();
const backupTimer = setInterval(checkDailyBackup, 60 * 60 * 1000).unref();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    clearInterval(backupTimer);
    void app
      .close()
      .then(() => dailyBackup)
      .then(() => ctx.close())
      .then(() => process.exit(0));
  });
}
