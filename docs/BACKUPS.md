# Backups and restore

Open **Settings → Backups** on the computer running Mnemo. **Back up now** creates a snapshot immediately. Automatic snapshots run daily while Mnemo is running, with seven daily and four weekly slots by default. You can change retention and the backup folder in Settings. A retention of zero disables that rotation slot. Manual, pre-update and pre-migration snapshots stay until you remove them from backup storage.

Snapshots include learning files, local settings, plugins and SQLite data such as review progress. Treat them as private. They can contain the same sensitive data as your live folder, including provider API settings. Mnemo skips symbolic links and regenerates its local API connection file on startup.

## Restore a snapshot

In **Settings → Backups**, choose **Restore copy** next to a snapshot. Mnemo restores the snapshot into a new folder alongside the current data folder and checks the copied database. To switch to it, select that folder in the setup wizard and restart Mnemo. If you use a fixed data path, start Mnemo with the restored folder:

```sh
mnemo --data-dir "/path/to/restored-copy"
```

You can also work without starting the server:

```sh
mnemo backup
mnemo backup --list
mnemo restore <backup-id> --to "/path/to/new-copy"
```

Pass `--data-dir` to use a different data root or `--backup-dir` to read or write another backup directory. The restore target must be a new folder outside the live data and backup folders. Its parent directory must exist.

## Before an update

The official install scripts take a pre-update snapshot before replacing an existing installation. If the installed release lacks the backup command, the installer stages the new release separately and runs its backup command first. An unsuccessful backup stops the app update.

Before an update that bypasses the install scripts, such as running `npm update -g` directly or replacing a container image, take a snapshot yourself:

```sh
mnemo backup --before-update
```

Mnemo also takes a snapshot before migrating existing files or the database at startup.
