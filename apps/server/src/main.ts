import { syncAgentFiles } from "./agent-files.js";
import { loadOrCreateToken, writeApiInfo } from "./api-token.js";
import { buildApp } from "./app.js";
import { isLoopbackHost, readConfig } from "./config.js";
import { createContext } from "./context.js";

const config = readConfig();
const ctx = await createContext({
  dataRoot: config.dataRoot,
  watch: { onError: (err) => app.log.warn({ err }, "file watcher error") },
});
const apiToken = loadOrCreateToken(ctx.dataRoot);
const app = buildApp({
  ctx,
  logger: true,
  loopbackOnly: isLoopbackHost(config.host),
  apiToken,
});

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
  await app.listen({ host: config.host, port: config.port });
  const host = config.host.includes(":") ? `[${config.host}]` : config.host;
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

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void app
      .close()
      .then(() => ctx.close())
      .then(() => process.exit(0));
  });
}
