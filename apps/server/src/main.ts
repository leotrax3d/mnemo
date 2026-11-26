import { buildApp } from "./app.js";
import { isLoopbackHost, readConfig } from "./config.js";
import { createContext } from "./context.js";

const config = readConfig();
const ctx = await createContext({
  dataRoot: config.dataRoot,
  watch: { onError: (err) => app.log.warn({ err }, "file watcher error") },
});
const app = buildApp({ ctx, logger: true, loopbackOnly: isLoopbackHost(config.host) });

app.log.info(
  {
    dataRoot: ctx.dataRoot,
    workspaces: ctx.loadReport.workspaces,
    objects: ctx.loadReport.objects,
  },
  "data loaded",
);
for (const bad of ctx.loadReport.invalid) app.log.warn(bad, "skipped invalid file");

try {
  await app.listen({ host: config.host, port: config.port });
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
