# Releases

## Automatic npm publication

The **Publish npm** workflow publishes `mnemo-app@latest` when a push reaches `main` in
`leotrax3d/mnemo`. It runs the repository checks, builds the versioned tarball, installs that
tarball in a temporary project, and verifies that the packaged CLI starts the web app and API.
The publish job uploads the exact tarball from the build job.

The workflow allocates its version above all published stable versions on npm. If the root
`package.json` version is higher, it uses that version. Otherwise, it increments the registry's
highest stable patch. It also checks the proposed version directly on npm before building. This leaves the checkout and git tags untouched. Runs are serialized and
check the tip of `main` again immediately before publishing. The publish job waits up to five
minutes for the npm dist-tag and the exact version manifest to reflect the successful upload
before another run can allocate a version. If that check times out, inspect the registry and
rerun the workflow on the current `main` revision. To retry the current revision,
rerun or manually dispatch **Publish npm** on `main`. The workflow skips a revision that already
matches the npm `latest` manifest's source commit.

The npm package's trusted publisher must authorize `leotrax3d/mnemo`,
`publish-npm.yml`, and the publish action. GitHub-hosted runners use Node 24 and npm's OIDC
authentication. Public releases receive automatic provenance.
See [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/).

Use `npm view mnemo-app@latest version gitHead` to confirm which commit is available.
Build and test a tarball locally with:

```sh
pnpm release:build --version 0.2.0
node scripts/smoke-release.mjs release/mnemo-app-0.2.0.tgz 0.2.0
```

## Draft a GitHub release

1. Complete the [legal checklist](LEGAL.md) and [name check](NAMING.md) where applicable.
2. Bump the root package version using [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Move the relevant entries from **Unreleased** to the new version in the [changelog](../CHANGELOG.md) and update its links.
3. After the changes land on main and CI passes, create and push the corresponding `v<version>` tag. For example, use `v0.2.0` for package version `0.2.0`.
4. Run **Draft release** from main in GitHub Actions and enter the tag. The workflow checks the tag and version, runs the checks, builds the npm tarball, and creates a GitHub release draft with notes grouped by conventional commits. Review those notes against the changelog.
5. Install and verify the tarball, then publish the draft when ready. The GitHub release draft and the npm workflow run independently.

Preview the generated notes locally by checking out the tag and running `node scripts/release-notes.mjs v0.2.0` with the tag you checked out. Use `feat:`, `fix:`, `docs:`, `perf:`, `refactor:`, or `revert:` in release-relevant commit subjects. Use `!` after the type or scope, or a `BREAKING CHANGE:` footer, for breaking changes.
