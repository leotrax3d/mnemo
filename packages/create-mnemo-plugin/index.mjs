#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const name = process.argv[2];
if (!name || !/^[a-z][a-z0-9_-]{0,63}$/.test(name) || process.argv.length !== 3) {
  console.error("Usage: create-mnemo-plugin <plugin-name>");
  process.exit(1);
}

const template = new URL("./template/", import.meta.url);
const packagedApi = new URL("./api.ts", import.meta.url);
const workspaceApi = new URL("../core/src/plugins.ts", import.meta.url);
const api = fs.readFileSync(fs.existsSync(packagedApi) ? packagedApi : workspaceApi);
const target = path.resolve(name);
fs.mkdirSync(target);
fs.cpSync(template, target, { recursive: true, errorOnExist: true });
fs.writeFileSync(path.join(target, "src", "api.ts"), api);
for (const file of ["package.json", "mnemo.plugin.json"]) {
  const pathname = path.join(target, file);
  const manifest = JSON.parse(fs.readFileSync(pathname, "utf8"));
  fs.writeFileSync(pathname, JSON.stringify({ ...manifest, name }, null, 2) + "\n");
}
console.log(`Created ${target}. Run npm install and npm run build inside it.`);
