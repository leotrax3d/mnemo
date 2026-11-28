import assert from "node:assert/strict";
import { test } from "node:test";
import { isStableVersion, nextReleaseVersion } from "./release-version.mjs";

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
