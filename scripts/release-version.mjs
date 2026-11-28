import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const registry = "https://registry.npmjs.org";
const packageName = "mnemo-app";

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

/** The package catalog can be cached after the dedicated dist-tags endpoint has advanced. */
export function registryReleaseMetadata(catalog, tags, exactLatest) {
  if (
    !catalog?.versions ||
    typeof tags?.latest !== "string" ||
    exactLatest?.version !== tags.latest
  )
    throw new Error("The npm registry did not return a matching latest package version");
  return {
    "dist-tags": tags,
    versions: { ...catalog.versions, [tags.latest]: exactLatest },
  };
}

/** Reject a version that exists even when neither registry index has caught up. */
export async function allocateReleaseVersion(rootVersion, metadata, revision, readExact) {
  const known = { ...metadata, versions: { ...metadata.versions } };
  for (let attempt = 0; attempt < 10; attempt++) {
    const version = nextReleaseVersion(rootVersion, known, revision);
    if (!version) return null;
    const published = await readExact(version);
    if (!published) return version;
    if (published.version !== version)
      throw new Error("The npm registry returned unexpected package version metadata");
    if (revision && published.gitHead === revision) return null;
    known.versions[version] = published;
  }
  throw new Error("The npm registry did not provide an unused version after ten attempts");
}

async function readRegistry(path, { allowMissing = false } = {}) {
  const res = await fetch(registry + path, {
    headers: { Accept: "application/json", "Cache-Control": "no-cache" },
    signal: AbortSignal.timeout(15_000),
  });
  if (allowMissing && res.status === 404) return null;
  if (!res.ok) throw new Error(`Cannot read ${path} from npm (HTTP ${res.status})`);
  return res.json();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const [catalog, tags] = await Promise.all([
    readRegistry(`/${packageName}`),
    readRegistry(`/-/package/${packageName}/dist-tags`),
  ]);
  if (typeof tags.latest !== "string") throw new Error("The npm package has no latest dist-tag");
  const latest = await readRegistry(`/${packageName}/${encodeURIComponent(tags.latest)}`);
  const metadata = registryReleaseMetadata(catalog, tags, latest);
  const version = await allocateReleaseVersion(
    packageJson.version,
    metadata,
    process.env.GITHUB_SHA,
    (version) => readRegistry(`/${packageName}/${version}`, { allowMissing: true }),
  );
  if (version) process.stdout.write(`${version}\n`);
}
