#!/usr/bin/env node
/**
 * Builds the npm package `mnemo-app` (command: `mnemo`) into release/:
 *
 *   release/mnemo-app/            package root (also what the Dockerfile installs)
 *     package.json                third-party deps of all runtime packages + tsx
 *     bin/mnemo.mjs
 *     web/                        apps/web/dist
 *     node_modules/@mnemo/*       workspace packages as TypeScript sources (bundleDependencies)
 *   release/mnemo-app-<version>.tgz   `npm pack` output
 *
 * The workspace packages are shipped as sources, not bundled: providers, skills and ingest read
 * prompt, skill and language files next to their sources, and mnemo-mcp is started as its own
 * process with tsx. Usage: `pnpm release:build [--skip-web] [--no-pack] [--version <stable>]`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isStableVersion } from "./release-version.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "release");
const pkgDir = path.join(out, "mnemo-app");
const { values: args } = parseArgs({
  options: {
    "skip-web": { type: "boolean" },
    "no-pack": { type: "boolean" },
    version: { type: "string" },
    "source-sha": { type: "string" },
  },
});
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
if (args.version !== undefined && !isStableVersion(args.version))
  throw new Error("--version must be a stable semver (major.minor.patch)");
const version = args.version ?? rootPkg.version;
const revision = args["source-sha"];
if (revision !== undefined && !/^[0-9a-f]{40}$/.test(revision))
  throw new Error("--source-sha must be a 40-character Git commit SHA");

/** Runtime workspace packages, in dependency order. */
const PACKAGES = {
  "@mnemo/core": "packages/core",
  "@mnemo/skills": "packages/skills",
  "@mnemo/mcp": "packages/mcp",
  "@mnemo/providers": "packages/providers",
  "@mnemo/ingest": "packages/ingest",
  "@mnemo/export": "packages/export",
  "@mnemo/server": "apps/server",
};

const SKIP_DIRS = new Set(["node_modules", "testing", "scripts", "dist"]);
const SKIP_FILE = (name) =>
  /\.test\.tsx?$/.test(name) || name === "tsconfig.json" || name.endsWith(".tsbuildinfo");

function run(cmd, argv, cwd = root) {
  console.log(`$ ${cmd} ${argv.join(" ")}`);
  execFileSync(cmd, argv, { cwd, stdio: "inherit", shell: process.platform === "win32" });
}

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) copyTree(src, dst);
    } else if (!SKIP_FILE(entry.name)) fs.copyFileSync(src, dst);
  }
}

if (!args["skip-web"]) run("pnpm", ["--filter", "@mnemo/web", "build"]);
const webDist = path.join(root, "apps", "web", "dist");
if (!fs.existsSync(path.join(webDist, "index.html"))) throw new Error("apps/web/dist is missing");

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(pkgDir, { recursive: true });

const deps = {};
for (const [name, dir] of Object.entries(PACKAGES)) {
  const src = path.join(root, dir);
  const pkg = JSON.parse(fs.readFileSync(path.join(src, "package.json"), "utf8"));
  for (const [dep, range] of Object.entries(pkg.dependencies ?? {})) {
    if (range.startsWith("workspace:")) continue;
    if (deps[dep] && deps[dep] !== range)
      console.warn(`! ${dep}: ${deps[dep]} vs ${range} (${name}); keeping the first`);
    deps[dep] ??= range;
  }
  const dst = path.join(pkgDir, "node_modules", ...name.split("/"));
  copyTree(src, dst);
  // Testing-only exports point at files that aren't shipped.
  const exportsMap = Object.fromEntries(
    Object.entries(pkg.exports ?? {}).filter(([k]) => !/testing|test-utils|harness/.test(k)),
  );
  const shipped = {
    name,
    version,
    private: true,
    license: pkg.license,
    type: pkg.type,
    ...(Object.keys(exportsMap).length ? { exports: exportsMap } : {}),
    dependencies: Object.fromEntries(
      Object.entries(pkg.dependencies ?? {}).map(([d, r]) => [
        d,
        r.startsWith("workspace:") ? version : r,
      ]),
    ),
  };
  fs.writeFileSync(path.join(dst, "package.json"), `${JSON.stringify(shipped, null, 2)}\n`);
}

// tsx runs the TypeScript sources (server and the mnemo-mcp child process).
const tsx = JSON.parse(fs.readFileSync(path.join(root, "apps", "server", "package.json"), "utf8"))
  .devDependencies.tsx;
deps.tsx = tsx;

const sorted = Object.fromEntries(Object.entries(deps).sort(([a], [b]) => a.localeCompare(b)));
const bundled = Object.keys(PACKAGES);
const manifest = {
  name: "mnemo-app",
  version,
  ...(revision ? { gitHead: revision } : {}),
  description: rootPkg.description,
  license: "MIT",
  type: "module",
  bin: { mnemo: "bin/mnemo.mjs" },
  engines: { node: ">=22" },
  repository: { type: "git", url: "git+https://github.com/leotrax3d/mnemo.git" },
  homepage: "https://github.com/leotrax3d/mnemo#readme",
  keywords: [
    "learning",
    "flashcards",
    "spaced-repetition",
    "fsrs",
    "mcp",
    "claude-code",
    "self-hosted",
  ],
  files: ["bin", "web", "README.md", "LICENSE"],
  dependencies: { ...sorted, ...Object.fromEntries(bundled.map((n) => [n, version])) },
  bundleDependencies: bundled,
};
fs.writeFileSync(path.join(pkgDir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
copyTree(path.join(root, "bin"), path.join(pkgDir, "bin"));
copyTree(webDist, path.join(pkgDir, "web"));
for (const f of ["README.md", "LICENSE"]) fs.copyFileSync(path.join(root, f), path.join(pkgDir, f));

if (!args["no-pack"]) {
  run("npm", ["pack", "--pack-destination", out], pkgDir);
  console.log(`\nBuilt ${path.join(out, `mnemo-app-${version}.tgz`)}`);
  console.log("Try it:  npm i -g ./release/mnemo-app-" + version + ".tgz && mnemo --open");
}
