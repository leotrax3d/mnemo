import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { isLoopbackHost, mnemoHome } from "./config.js";

const exec = promisify(execFile);
const VERSION = "2.11.9";
const LOCAL = "127.0.0.1";
const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
const DOWNLOAD_HOSTS = new Set([
  "github.com",
  "release-assets.githubusercontent.com",
  "objects.githubusercontent.com",
]);
const assets: Record<string, { name: string; sha256: string }> = {
  "win32-x64": {
    name: "windows_amd64.zip",
    sha256: "ad93112d335ee687100c4c9f11bced16ca590377976b7fe7883882b9e797e472",
  },
  "win32-arm64": {
    name: "windows_arm64.zip",
    sha256: "bdf5fa34e7f3646ee04f59634d66cbcbfa39516f08108d8661ff3ceb3913a0c7",
  },
  "linux-x64": {
    name: "linux_amd64.tar.gz",
    sha256: "5b8cb7faf8726a2028ad96a66e54e6e81e8f361bc6175e5d22bbd997cc5177fb",
  },
  "linux-arm64": {
    name: "linux_arm64.tar.gz",
    sha256: "5e377cff994fc9362a6fcf695c53f226cfca3a3ef85bd3a3687cf252d6310165",
  },
  "darwin-x64": {
    name: "mac_amd64.tar.gz",
    sha256: "22af256a2cc45606f6bfa8786cd89130529331319665926f4e972234a658fb30",
  },
  "darwin-arm64": {
    name: "mac_arm64.tar.gz",
    sha256: "d075afc620376679a77b453399bf7ada264cab3280b2833e4ed1372abc0c1c13",
  },
};

function stateDirectory(): string {
  return path.join(mnemoHome(), "desktop-https");
}

function rootCertificate(directory: string): string {
  return path.join(directory, "tls", "pki", "authorities", "local", "root.crt");
}

function systemCommand(executable: string): string {
  return process.platform === "win32"
    ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", `${executable}.exe`)
    : process.platform === "darwin"
      ? path.join("/usr/bin", executable)
      : executable;
}

export function desktopHttpsPorts(
  host: string | undefined,
  remoteEnabled: boolean,
  appPort: string | undefined,
  tlsPort: string | undefined,
) {
  if (host && !isLoopbackHost(host))
    throw new Error(
      "Desktop HTTPS listens on this computer only. Use the HTTPS homeserver installer for remote access.",
    );
  if (remoteEnabled)
    throw new Error(
      "Turn off the existing LAN listener in local Settings before starting desktop HTTPS. Use the HTTPS homeserver installer for remote access.",
    );
  const backend = Number(appPort ?? 4321);
  const frontend = Number(tlsPort ?? 7443);
  if (
    ![backend, frontend].every((port) => Number.isInteger(port) && port >= 1 && port <= 65535) ||
    backend === frontend
  )
    throw new Error("Choose distinct, valid ports for Mnemo and desktop HTTPS.");
  return { backend, frontend };
}

export function desktopHttpsConfig(
  storage: string,
  name: string,
  backend: number,
  frontend: number,
) {
  return {
    admin: { disabled: true, config: { persist: false } },
    storage: { module: "file_system", root: storage },
    apps: {
      pki: { certificate_authorities: { local: { name, install_trust: false } } },
      tls: { automation: { policies: [{ subjects: [LOCAL], issuers: [{ module: "internal" }] }] } },
      http: {
        servers: {
          desktop: {
            listen: [`${LOCAL}:${frontend}`],
            automatic_https: { disable_redirects: true },
            routes: [
              {
                match: [{ host: [LOCAL] }],
                handle: [
                  { handler: "reverse_proxy", upstreams: [{ dial: `${LOCAL}:${backend}` }] },
                ],
              },
            ],
          },
        },
      },
    },
  };
}

async function download(url: URL): Promise<Buffer> {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
    throw new Error("Enable TLS certificate verification before installing the HTTPS component.");
  const signal = AbortSignal.timeout(60_000);
  for (let redirects = 0; redirects <= 4; redirects++) {
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !DOWNLOAD_HOSTS.has(url.hostname)
    )
      throw new Error("The Caddy download left its official HTTPS hosts.");
    const response = await fetch(url, { redirect: "manual", signal });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = new URL(location, url);
      continue;
    }
    if (!response.ok || !response.body)
      throw new Error(`Caddy download failed (HTTP ${response.status}).`);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) return Buffer.concat(chunks, bytes);
        bytes += chunk.value.length;
        if (bytes > MAX_ARCHIVE_BYTES) throw new Error("Caddy download exceeded its size limit.");
        chunks.push(chunk.value);
      }
    } finally {
      await reader.cancel();
    }
  }
  throw new Error("Too many redirects while downloading Caddy.");
}

async function caddyBinary(directory: string): Promise<string> {
  const target = `${process.platform}-${process.arch}`;
  const asset = assets[target];
  if (!asset) throw new Error(`Managed desktop HTTPS is unavailable on ${target}.`);
  const executable = process.platform === "win32" ? "caddy.exe" : "caddy";
  const installed = path.join(directory, `caddy-${VERSION}-${target}`);
  const binary = path.join(installed, executable);
  if (fs.existsSync(binary)) return binary;
  const archiveName = `caddy_${VERSION}_${asset.name}`;
  const bytes = await download(
    new URL(`https://github.com/caddyserver/caddy/releases/download/v${VERSION}/${archiveName}`),
  );
  if (createHash("sha256").update(bytes).digest("hex") !== asset.sha256)
    throw new Error("The Caddy release checksum did not match.");
  const staged = fs.mkdtempSync(path.join(directory, ".caddy-"));
  try {
    const archive = path.join(staged, archiveName);
    fs.writeFileSync(archive, bytes, { mode: 0o600 });
    await exec(systemCommand("tar"), ["-xf", archive, "-C", staged, executable], {
      windowsHide: true,
      timeout: 20_000,
    });
    fs.unlinkSync(archive);
    if (process.platform !== "win32") fs.chmodSync(path.join(staged, executable), 0o700);
    try {
      fs.renameSync(staged, installed);
    } catch (error) {
      if (!fs.existsSync(binary)) throw error;
    }
    return binary;
  } finally {
    fs.rmSync(staged, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function prepareDesktopHttps(backend: number, frontend: number) {
  const directory = stateDirectory();
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") fs.chmodSync(directory, 0o700);
  const binary = await caddyBinary(directory);
  const id = createHash("sha256")
    .update(fs.realpathSync(directory))
    .update(os.hostname())
    .digest("hex")
    .slice(0, 8);
  const storage = path.join(directory, "tls");
  const config = path.join(directory, `desktop-${frontend}.json`);
  fs.writeFileSync(
    config,
    JSON.stringify(desktopHttpsConfig(storage, `Mnemo Desktop HTTPS (${id})`, backend, frontend)),
    { mode: 0o600 },
  );
  return { binary, config, root: rootCertificate(directory), url: `https://${LOCAL}:${frontend}` };
}

function checkLocalReady(url: string, ca: Buffer): Promise<boolean> {
  return new Promise((resolve) => {
    const req = https.get(
      `${url}/api/health`,
      { ca, rejectUnauthorized: true, timeout: 1_000 },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(false);
          return;
        }
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          body += chunk;
          if (body.length > 4096) req.destroy();
        });
        res.on("end", () => resolve(isMnemoHealth(body)));
        res.on("error", () => resolve(false));
      },
    );
    req.on("error", () => resolve(false));
    req.on("close", () => resolve(false));
    req.on("timeout", () => req.destroy());
  });
}

function isMnemoHealth(body: string): boolean {
  try {
    const status = JSON.parse(body) as { ok?: boolean; name?: string } | null;
    return status?.ok === true && status.name === "mnemo";
  } catch {
    return false;
  }
}

export async function launchDesktopHttps(
  prepared: Awaited<ReturnType<typeof prepareDesktopHttps>>,
): Promise<ChildProcess> {
  const child = spawn(prepared.binary, ["run", "--config", prepared.config], {
    stdio: ["ignore", "ignore", "inherit"],
    windowsHide: true,
  });
  let failure: Error | undefined;
  child.once("error", (error) => {
    failure = error;
  });
  child.once("exit", (code) => {
    failure = new Error(`The desktop HTTPS component stopped (exit ${code}).`);
  });
  const childCleanup = () => child.kill();
  process.once("exit", childCleanup);
  child.once("close", () => process.off("exit", childCleanup));
  const deadline = Date.now() + 15_000;
  while (!failure && Date.now() < deadline) {
    const ca = fs.existsSync(prepared.root) ? fs.readFileSync(prepared.root) : null;
    if (ca && (await checkLocalReady(prepared.url, ca)) && !failure) return child;
    await sleep(150);
  }
  child.kill();
  throw failure ?? new Error("The desktop HTTPS endpoint did not become ready.");
}

/** When called by --open, use the ordinary platform trust store used by native clients. */
export async function trustedDesktopHttps(url: string): Promise<boolean> {
  try {
    const env = {
      ...process.env,
      CURL_CA_BUNDLE: undefined,
      SSL_CERT_FILE: undefined,
      SSL_CERT_DIR: undefined,
      CURL_SSL_BACKEND: undefined,
    };
    const { stdout } = await exec(
      systemCommand("curl"),
      [
        "-q",
        "--proto",
        "=https",
        "--noproxy",
        "*",
        "--max-time",
        "3",
        "--fail",
        "--silent",
        "--show-error",
        `${url}/api/health`,
      ],
      { env, windowsHide: true, timeout: 4_000, maxBuffer: 4096 },
    );
    return isMnemoHealth(stdout);
  } catch {
    return false;
  }
}

/** Explicit, per-user certificate trust changes. The helper never invokes an elevated installer. */
export async function manageDesktopTrust(untrust = false): Promise<void> {
  const root = rootCertificate(stateDirectory());
  if (!fs.existsSync(root))
    throw new Error("Start Mnemo with --https once to create its local certificate.");
  const certificate = new X509Certificate(fs.readFileSync(root));
  if (!certificate.ca || !certificate.subject.includes("Mnemo Desktop HTTPS"))
    throw new Error("The certificate does not belong to Mnemo desktop HTTPS.");
  const thumbprint = certificate.fingerprint.replaceAll(":", "");
  if (process.platform === "win32") {
    const args = untrust
      ? ["-user", "-delstore", "Root", thumbprint]
      : ["-user", "-addstore", "Root", root];
    await exec(systemCommand("certutil"), args, { windowsHide: true, timeout: 90_000 });
  } else if (process.platform === "darwin") {
    const keychain = path.join(os.homedir(), "Library", "Keychains", "login.keychain-db");
    const args = untrust
      ? ["delete-certificate", "-t", "-Z", thumbprint, keychain]
      : ["add-trusted-cert", "-r", "trustRoot", "-p", "ssl", "-k", keychain, root];
    await exec(systemCommand("security"), args, { timeout: 90_000 });
  } else {
    throw new Error(
      `${untrust ? "Remove" : "Install"} the Mnemo root in your operating system’s trusted certificate store: ${root}`,
    );
  }
}
