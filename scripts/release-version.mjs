import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const registry = "https://registry.npmjs.org/mnemo-app";

export function isStableVersion(value) {
  return (
    typeof value === "string" &&
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value) &&
    value.split(".").map(Number).every(Number.isSafeInteger)
  );
}

function compareStable(a, b) {
  const [majorA, minorA, patchA] = a.split(".").map(Number);
  const [majorB, minorB, patchB] = b.split(".").map(Number);
  return majorA - majorB || minorA - minorB || patchA - patchB;
}

/** Allocate above every published stable version, using the root version as a floor. */
export function nextReleaseVersion(rootVersion, metadata, revision) {
  if (!isStableVersion(rootVersion))
    throw new Error("The root release version must be stable semver");
  const latest = metadata?.["dist-tags"]?.latest;
  const versions = metadata?.versions;
  if (!versions || typeof latest !== "string" || !Object.hasOwn(versions, latest))
    throw new Error("The npm registry response is missing latest release metadata");
  if (revision && versions[latest]?.gitHead === revision) return null;

  const newestStable = Object.keys(versions).filter(isStableVersion).sort(compareStable).at(-1);
  if (!newestStable || compareStable(rootVersion, newestStable) > 0) return rootVersion;
  const [major, minor, patch] = newestStable.split(".").map(Number);
  const next = `${major}.${minor}.${patch + 1}`;
  if (!isStableVersion(next)) throw new Error("Cannot increment the latest stable patch version");
  return next;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const res = await fetch(registry, {
    headers: { Accept: "application/json", "Cache-Control": "no-cache" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Cannot read mnemo-app versions from npm (HTTP ${res.status})`);
  const metadata = await res.json();
  const version = nextReleaseVersion(packageJson.version, metadata, process.env.GITHUB_SHA);
  if (version) process.stdout.write(`${version}\n`);
}
