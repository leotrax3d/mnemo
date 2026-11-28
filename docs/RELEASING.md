# Draft a release

1. Complete the [legal checklist](LEGAL.md) and [name check](NAMING.md) where applicable.
2. Bump the root package version using [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Move the relevant entries from **Unreleased** to the new version in the [changelog](../CHANGELOG.md) and update its links.
3. After the changes land on main and CI passes, create and push the corresponding `v<version>` tag. For example, use `v0.2.0` for package version `0.2.0`.
4. Run **Draft release** from main in GitHub Actions and enter the tag. The workflow checks the tag and version, runs the checks, builds the npm tarball, and creates a GitHub release draft with notes grouped by conventional commits. Review those notes against the changelog.
5. Install and verify the tarball, then publish the draft when ready. npm publication is a separate maintainer action.

Preview the generated notes locally by checking out the tag and running `node scripts/release-notes.mjs v0.2.0` with the tag you checked out. Use `feat:`, `fix:`, `docs:`, `perf:`, `refactor:`, or `revert:` in release-relevant commit subjects. Use `!` after the type or scope, or a `BREAKING CHANGE:` footer, for breaking changes.
