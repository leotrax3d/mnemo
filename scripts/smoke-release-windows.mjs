import assert from "node:assert/strict";
import { execFileSync, execSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isStableVersion } from "./release-version.mjs";

const [archive, version] = process.argv.slice(2);
if (!archive || !isStableVersion(version)) {
  throw new Error("Usage: node scripts/smoke-release-windows.mjs <tarball> <expected-version>");
}
assert.equal(process.platform, "win32", "This regression requires Windows");
assert.match(process.versions.node, /^26\./);
const npm = execSync("npm --version", { encoding: "utf8" });
assert.match(npm.trim(), /^11\./);
console.log(
  `Checking global installation with Node ${process.versions.node} and npm ${npm.trim()}.`,
);

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "mnemo-win-release-"));
try {
  // Fixed arguments relative to the clean staging directory avoid quoting paths in cmd.exe.
  fs.copyFileSync(archive, path.join(temporary, "package.tgz"));
  execSync("npm install --global --prefix . ./package.tgz --no-audit --no-fund", {
    cwd: temporary,
    stdio: "inherit",
    timeout: 180_000,
    windowsHide: true,
  });
  const reported = execSync(".\\mnemo.cmd --version", {
    cwd: temporary,
    encoding: "utf8",
    timeout: 10_000,
    windowsHide: true,
  });
  assert.equal(reported.trim(), version);

  const installed = path.join(temporary, "node_modules", "mnemo-app");
  const load = createRequire(path.join(installed, "package.json"));
  for (const name of [
    "zod",
    "tsx",
    "better-sqlite3",
    "esbuild",
    `@esbuild/win32-${process.arch}/package.json`,
    "@napi-rs/canvas",
    `@napi-rs/canvas-win32-${process.arch}-msvc/package.json`,
  ]) {
    const location = fs.realpathSync(load.resolve(name));
    const relative = path.relative(fs.realpathSync(temporary), location);
    assert.ok(
      relative && !relative.startsWith("..") && !path.isAbsolute(relative),
      `${name} must resolve inside the fresh global npm prefix`,
    );
  }
  // Windows keeps imported native modules locked until their process exits.
  execFileSync(
    process.execPath,
    [
      "--input-type=commonjs",
      "--eval",
      `
    const assert = require("node:assert/strict");
    const canvas = require("@napi-rs/canvas").createCanvas(8, 8);
    assert.ok(canvas.toBuffer("image/png").length > 0);
    assert.match(require("esbuild").transformSync("let value: number = 42;", { loader: "ts" }).code, /42/);
  `,
    ],
    { cwd: installed, stdio: "inherit", timeout: 10_000, windowsHide: true },
  );
  const help = execFileSync(
    process.execPath,
    [path.join(installed, "bin", "mnemo.mjs"), "--help"],
    {
      encoding: "utf8",
      timeout: 10_000,
      windowsHide: true,
    },
  );
  const protocol = /(?:^|\s)--http(?:\s|$)/m.test(help) ? ["--http"] : [];

  const reservation = net.createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const { port } = reservation.address();
  await new Promise((resolve, reject) =>
    reservation.close((error) => (error ? reject(error) : resolve())),
  );
  const child = spawn(
    process.execPath,
    [
      path.join(installed, "bin", "mnemo.mjs"),
      ...protocol,
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--data-dir",
      path.join(temporary, "data"),
    ],
    {
      cwd: temporary,
      env: { ...process.env, MNEMO_HOME: path.join(temporary, "home"), MNEMO_REMOTE: "0" },
      stdio: "inherit",
      windowsHide: true,
    },
  );
  const exited = once(child, "close").then(
    ([code]) => code,
    (error) => error,
  );
  try {
    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 20_000;
    let ready = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || !child.pid) {
        throw new Error(`Packaged server exited: ${await exited}`);
      }
      const health = await fetch(`${base}/api/health`, {
        signal: AbortSignal.timeout(1_000),
      }).catch(() => null);
      if (health?.ok && (await health.json()).ok) {
        const index = await fetch(base, { signal: AbortSignal.timeout(2_000) });
        assert.equal(index.status, 200);
        assert.match(await index.text(), /<div id="root"><\/div>/);
        ready = true;
        break;
      }
      await delay(200);
    }
    assert.ok(
      ready,
      "The globally installed package starts and serves its web build and SQLite-backed API",
    );
    console.log(`Verified the Windows npm global install of Mnemo ${version}.`);
  } finally {
    child.kill();
    await exited;
  }
} finally {
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
}
