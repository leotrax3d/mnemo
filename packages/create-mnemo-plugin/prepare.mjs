import fs from "node:fs";
fs.copyFileSync(
  new URL("../core/src/plugins.ts", import.meta.url),
  new URL("./api.ts", import.meta.url),
);
