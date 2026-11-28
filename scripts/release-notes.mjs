import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const tag = process.argv[2];

if (
  !/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(
    tag ?? "",
  ) ||
  tag !== `v${version}`
) {
  throw new Error("Expected a v<version> tag matching package.json");
}
if (git("rev-parse", `refs/tags/${tag}^{commit}`) !== git("rev-parse", "HEAD")) {
  throw new Error("Check out the release tag before generating notes");
}

let previousTag;
try {
  previousTag = execFileSync(
    "git",
    [
      "describe",
      "--abbrev=0",
      "--tags",
      "--first-parent",
      "--match",
      "v[0-9]*.[0-9]*.[0-9]*",
      "HEAD^",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();
} catch (error) {
  if (error.status !== 128) throw error;
}
const range = previousTag ? `${previousTag}..HEAD` : "HEAD";
const commits = git("log", "-z", "--no-merges", "--format=%B", range).split("\0");
const groups = new Map([
  ["Breaking changes", []],
  ["Added", []],
  ["Changed", []],
  ["Fixed", []],
  ["Documentation", []],
]);
const category = {
  feat: "Added",
  fix: "Fixed",
  perf: "Changed",
  refactor: "Changed",
  revert: "Changed",
  docs: "Documentation",
};

for (const message of commits) {
  const [subject, ...body] = message.trim().split("\n");
  const match = /^([a-z]+)(?:\(([^)]+)\))?(!)?: (.+)$/.exec(subject);
  if (!match) continue;
  const [, type, scope, marker, description] = match;
  const breaking = marker || body.some((line) => /^BREAKING(?: |-)?CHANGE:/.test(line));
  const heading = breaking ? "Breaking changes" : category[type];
  groups.get(heading)?.push(`- ${scope ? `**${scope}** — ` : ""}${description}`);
}

console.log(`Changes in ${tag}${previousTag ? ` since ${previousTag}` : ""}.`);
for (const [heading, changes] of groups) {
  if (changes.length) console.log(`\n## ${heading}\n\n${changes.join("\n")}`);
}
