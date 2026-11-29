import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isStableVersion } from "./release-version.mjs";

const [archive, version] = process.argv.slice(2);
if (!archive || !isStableVersion(version))
  throw new Error("Usage: node scripts/smoke-release.mjs <tarball> <expected-version>");

const recent = fs.mkdtempSync(path.join(os.tmpdir(), "mnemo-release-smoke-"));
try {
  // Use a fixed relative archive name when npm is launched through cmd.exe on Windows.
  fs.copyFileSync(archive, path.join(recent, "package.tgz"));
  fs.writeFileSync(
    path.join(recent, "package.json"),
    JSON.stringify({
      private: true,
      allowScripts: { "better-sqlite3": true, esbuild: true, "tesseract.js": false },
    }),
  );
  execFileSync("npm", ["install", "./package.tgz", "--no-audit", "--no-fund"], {
    cwd: recent,
    shell: process.platform === "win32",
    stdio: "inherit",
    timeout: 180_000,
    windowsHide: true,
  });

  const cli = path.join(recent, "node_modules", "mnemo-app", "bin", "mnemo.mjs");
  const reported = execFileSync(process.execPath, [cli, "--version"], { encoding: "utf8" });
  assert.equal(reported.trim(), version);

  const reservation = net.createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  await new Promise((resolve, reject) =>
    reservation.close((error) => (error ? reject(error) : resolve())),
  );
  const child = spawn(
    process.execPath,
    [
      cli,
      "--http",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--data-dir",
      path.join(recent, "data"),
    ],
    {
      cwd: recent,
      env: { ...process.env, MNEMO_HOME: path.join(recent, "home") },
      stdio: "inherit",
      windowsHide: true,
    },
  );
  const result = once(child, "close").then(
    ([code]) => code,
    (error) => error,
  );
  try {
    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 20_000;
    let ready = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || !child.pid)
        throw new Error(`Packaged server exited: ${await result}`);
      const health = await fetch(`${base}/api/health`, {
        signal: AbortSignal.timeout(1_000),
      }).catch(() => null);
      if (health?.ok && (await health.json()).ok) {
        await checkWeb(base);
        ready = true;
        console.log(`Installed package ${version} starts and serves its web build and API.`);
        break;
      }
      await delay(200);
    }
    if (!ready) throw new Error("Packaged server did not become ready");
  } finally {
    child.kill();
    await result;
  }
} finally {
  fs.rmSync(recent, { recursive: true, force: true, maxRetries: 5 });
}

async function checkWeb(base) {
  const index = await fetch(base, { signal: AbortSignal.timeout(2_000) });
  assert.equal(index.status, 200);
  const html = await index.text();
  assert.match(html, /<div id="root"><\/div>/);
  const entry = html.match(/<script[^>]+src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(entry, "The production app has a JavaScript entry chunk");
  assert.equal((await fetch(base + entry, { signal: AbortSignal.timeout(2_000) })).status, 200);
  const plugins = await fetch(`${base}/api/plugins`, { signal: AbortSignal.timeout(2_000) });
  assert.equal(plugins.status, 200);
  assert.deepEqual(await plugins.json(), []);
}
