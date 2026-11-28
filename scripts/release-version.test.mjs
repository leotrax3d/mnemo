import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allocateReleaseVersion,
  isStableVersion,
  nextReleaseVersion,
  registryReleaseMetadata,
} from "./release-version.mjs";

function packument(latest, ...versions) {
  return {
    "dist-tags": { latest },
    versions: Object.fromEntries([latest, ...versions].map((version) => [version, {}])),
  };
}

test("increments the highest stable release numerically even when latest was moved back", () => {
  const npm = packument("0.1.9", "0.1.10", "0.2.0-rc.1");
  assert.equal(nextReleaseVersion("0.1.0", npm), "0.1.11");
});

test("honors a newer root version", () => {
  assert.equal(nextReleaseVersion("1.0.0", packument("0.9.99")), "1.0.0");
  assert.equal(nextReleaseVersion("0.3.0", packument("0.3.0")), "0.3.1");
});

test("a rerun skips the current published revision", () => {
  const npm = packument("0.1.2");
  npm.versions["0.1.2"].gitHead = "a".repeat(40);
  assert.equal(nextReleaseVersion("0.1.0", npm, "a".repeat(40)), null);
  assert.equal(nextReleaseVersion("0.1.0", npm, "b".repeat(40)), "0.1.3");
});

test("fails safely if registry metadata or an override version is invalid", () => {
  assert.throws(() => nextReleaseVersion("0.1.0", {}), /missing latest release metadata/);
  assert.throws(() => nextReleaseVersion("0.1.0-dev", packument("0.1.0")), /stable semver/);
  for (const invalid of ["01.0.0", "v1.0.0", "1.0.0+ci", "../package", "9007199254740992.0.0"])
    assert.equal(isStableVersion(invalid), false);
});

test("the fresh latest dist-tag and exact manifest override a lagging catalog", () => {
  const catalog = packument("0.1.1", "0.1.0");
  const revision = "a".repeat(40);
  const registry = registryReleaseMetadata(
    catalog,
    { latest: "0.1.2" },
    { version: "0.1.2", gitHead: revision },
  );
  assert.equal(nextReleaseVersion("0.1.0", registry), "0.1.3");
  assert.equal(nextReleaseVersion("0.1.0", registry, revision), null);
  assert.throws(
    () => registryReleaseMetadata(catalog, { latest: "0.1.2" }, { version: "0.1.1" }),
    /did not return a matching latest package version/,
  );
});

test("probes the exact candidate rather than reusing an existing reserved version", async () => {
  const latest = packument("0.1.1");
  const previousCommit = "b".repeat(40);
  const calls = [];
  const readExact = (version) => {
    calls.push(version);
    return Promise.resolve(version === "0.1.2" ? { version, gitHead: previousCommit } : null);
  };
  assert.equal(await allocateReleaseVersion("0.1.0", latest, "a".repeat(40), readExact), "0.1.3");
  assert.deepEqual(calls, ["0.1.2", "0.1.3"]);
  assert.equal(await allocateReleaseVersion("0.1.0", latest, previousCommit, readExact), null);
});
