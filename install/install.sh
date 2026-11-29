#!/bin/sh
# Mnemo installer for macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/leotrax3d/mnemo/main/install/install.sh | sh
#
# What it does (it shows this plan and asks before changing anything):
#   1. Uses your Node.js if it is 22 or newer. Otherwise downloads a portable Node.js 22 into
#      ~/.mnemo/node (checked against nodejs.org's SHA-256 list). No sudo.
#   2. npm install -g mnemo-app. If the global npm folder isn't writable, installs into
#      ~/.mnemo/npm instead and links ~/.local/bin/mnemo.
#   3. A launcher: Mnemo in your app menu (Linux) or ~/Applications/Mnemo.command (macOS).
#   4. Starts Mnemo and opens it in your browser.
# Safe to run again: it updates Mnemo and skips what is already there.
# Undo everything with: mnemo uninstall   (your learning data is kept)
#
# Options: sh install.sh --yes --no-launch --no-shortcuts --dry-run --trust-local-https
#          (with curl | sh: curl ... | sh -s -- --yes)

set -eu

NODE_MAJOR=22
PACKAGE=mnemo-app
MNEMO_HOME=${MNEMO_HOME:-"$HOME/.mnemo"}
PORTABLE_NODE="$MNEMO_HOME/node"
YES=${MNEMO_YES:-0}
LAUNCH=1
SHORTCUTS=1
DRY=0
TRUST=0
for arg in "$@"; do
  case "$arg" in
    --yes|-y) YES=1 ;;
    --no-launch) LAUNCH=0 ;;
    --no-shortcuts) SHORTCUTS=0 ;;
    --dry-run) DRY=1 ;;
    --trust-local-https) TRUST=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '%s\n' "$*"; }
step() { printf '\033[36m==> %s\033[0m\n' "$*"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

node_major() {
  "$1" --version 2>/dev/null | sed -n 's/^v\([0-9]*\)\..*/\1/p'
}

OS=$(uname -s)
case "$OS" in
  Darwin) PLATFORM=darwin ;;
  Linux) PLATFORM=linux ;;
  *) die "unsupported system $OS (use the Windows installer or Docker)" ;;
esac
case "$(uname -m)" in
  x86_64|amd64) ARCH=x64 ;;
  arm64|aarch64) ARCH=arm64 ;;
  *) ARCH="" ;;
esac

# ---------------------------------------------------------------- plan
NODE_BIN=""
if command -v node >/dev/null 2>&1 && [ "$(node_major node)" -ge "$NODE_MAJOR" ] 2>/dev/null; then
  NODE_BIN=$(command -v node)
elif [ -x "$PORTABLE_NODE/bin/node" ] && [ "$(node_major "$PORTABLE_NODE/bin/node")" -ge "$NODE_MAJOR" ] 2>/dev/null; then
  NODE_BIN="$PORTABLE_NODE/bin/node"
fi
NEED_NODE=0
[ -z "$NODE_BIN" ] && NEED_NODE=1
[ "$NEED_NODE" = 1 ] && [ -z "$ARCH" ] && die "no portable Node.js for $(uname -m); install Node.js $NODE_MAJOR yourself and re-run"

say ""
say "Mnemo installer"
say "This will:"
if [ "$NEED_NODE" = 1 ]; then
  say "  - download portable Node.js $NODE_MAJOR ($PLATFORM-$ARCH) from nodejs.org into $PORTABLE_NODE"
else
  say "  - use Node.js at $NODE_BIN"
fi
say "  - save a backup of existing learning data before updating Mnemo"
say "  - run: npm install -g $PACKAGE@latest (or into $MNEMO_HOME/npm if the global folder isn't writable)"
if [ "$SHORTCUTS" = 1 ]; then
  if [ "$PLATFORM" = darwin ]; then say "  - create ~/Applications/Mnemo.command"; else say "  - add Mnemo to your app menu (~/.local/share/applications)"; fi
fi
[ "$LAUNCH" = 1 ] && say "  - start Mnemo on https://127.0.0.1:7443 and open it after certificate trust"
say "No sudo needed. Undo with: mnemo uninstall"
say ""

if [ "$DRY" = 1 ]; then say "Dry run: nothing changed."; exit 0; fi
if [ "$YES" != 1 ]; then
  if [ -r /dev/tty ]; then
    printf 'Continue? [Y/n] '
    read -r answer </dev/tty || answer=""
    case "$answer" in ""|y|Y|yes|YES) ;; *) say "Nothing changed."; exit 0 ;; esac
    if [ "$LAUNCH" = 1 ] && [ "$TRUST" = 0 ] && [ "$PLATFORM" = darwin ]; then
      printf 'Trust Mnemo’s separate local HTTPS root in your login keychain? [y/N] '
      read -r answer </dev/tty || answer=""
      case "$answer" in y|Y|yes|YES) TRUST=1 ;; esac
    fi
  else
    die "no terminal to ask; re-run with --yes"
  fi
fi

mkdir -p "$MNEMO_HOME"

# ---------------------------------------------------------------- node
sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1; fi
}
fetch() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL "$1" -o "$2"
  else wget -qO "$2" "$1"; fi
}

PORTABLE=0
if [ "$NEED_NODE" = 1 ]; then
  step "Downloading Node.js $NODE_MAJOR"
  base="https://nodejs.org/dist/latest-v$NODE_MAJOR.x"
  tmp=$(mktemp -d)
  fetch "$base/SHASUMS256.txt" "$tmp/SHASUMS256.txt"
  line=$(grep "node-v[0-9.]*-$PLATFORM-$ARCH.tar.gz\$" "$tmp/SHASUMS256.txt" | head -n 1)
  [ -n "$line" ] || die "no Node.js $NODE_MAJOR build for $PLATFORM-$ARCH"
  want=$(printf '%s' "$line" | cut -d' ' -f1)
  file=$(printf '%s' "$line" | awk '{print $2}')
  fetch "$base/$file" "$tmp/$file"
  [ "$(sha256 "$tmp/$file")" = "$want" ] || { rm -rf "$tmp"; die "checksum mismatch for $file; download aborted"; }
  tar -xzf "$tmp/$file" -C "$tmp"
  rm -rf "$PORTABLE_NODE"
  mv "$tmp/${file%.tar.gz}" "$PORTABLE_NODE"
  rm -rf "$tmp"
  NODE_BIN="$PORTABLE_NODE/bin/node"
fi
NODE_DIR=$(dirname "$NODE_BIN")
[ "$NODE_DIR" = "$PORTABLE_NODE/bin" ] && PORTABLE=1
PATH="$NODE_DIR:$PATH"
export PATH

# ---------------------------------------------------------------- mnemo
PREFIX=$(npm prefix -g)
if [ ! -w "$PREFIX" ] || { [ -d "$PREFIX/lib/node_modules" ] && [ ! -w "$PREFIX/lib/node_modules" ]; }; then
  PREFIX="$MNEMO_HOME/npm"
  say "    $(npm prefix -g) isn't writable without sudo; installing into $PREFIX"
fi
installed="$(npm root -g --prefix "$PREFIX")/$PACKAGE"
if [ -d "$installed" ] || [ -f "$MNEMO_HOME/install.json" ]; then
  step "Backing up Mnemo before updating"
  if [ -f "$installed/node_modules/@mnemo/server/src/cli/backup.ts" ]; then
    "$NODE_BIN" "$installed/bin/mnemo.mjs" backup --before-update ||
      die "Backup failed. Mnemo was not updated."
  else
    # Older installs have no backup command. Run the new CLI from a separate prefix.
    (
      stage=$(mktemp -d "${TMPDIR:-/tmp}/mnemo-update.XXXXXX") || exit 1
      trap 'rm -rf "$stage"' 0
      trap 'exit 1' HUP INT TERM
      npm install -g --prefix "$stage" "$PACKAGE@latest" --no-fund --no-audit || exit 1
      staged="$(npm root -g --prefix "$stage")/$PACKAGE" || exit 1
      "$NODE_BIN" "$staged/bin/mnemo.mjs" backup --before-update
    ) || die "Backup failed. Mnemo was not updated."
  fi
fi
step "Installing Mnemo (npm install -g $PACKAGE)"
npm install -g --prefix "$PREFIX" "$PACKAGE@latest" --no-fund --no-audit
MNEMO_BIN="$PREFIX/bin/mnemo"
[ -x "$MNEMO_BIN" ] || die "mnemo was not installed to $MNEMO_BIN"
[ -f "$installed/node_modules/@mnemo/server/src/desktop-https.ts" ] ||
  die "This registry release does not have desktop HTTPS yet. Retry the installer once the HTTPS release is available."

LINK=""
if ! command -v mnemo >/dev/null 2>&1 || [ "$(command -v mnemo)" != "$MNEMO_BIN" ]; then
  mkdir -p "$HOME/.local/bin"
  # A tiny wrapper so `mnemo` uses the right Node even when it isn't on PATH.
  LINK="$HOME/.local/bin/mnemo"
  printf '#!/bin/sh\nPATH="%s:$PATH" exec "%s" "$@"\n' "$NODE_DIR" "$MNEMO_BIN" >"$LINK"
  chmod +x "$LINK"
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) say "    Add ~/.local/bin to your PATH to run \`mnemo\` from any terminal." ;; esac
fi

# ---------------------------------------------------------------- shortcuts
SHORTCUT=""
if [ "$SHORTCUTS" = 1 ]; then
  step "Creating launcher"
  if [ "$PLATFORM" = darwin ]; then
    mkdir -p "$HOME/Applications"
    SHORTCUT="$HOME/Applications/Mnemo.command"
    printf '#!/bin/sh\nPATH="%s:$PATH" exec "%s" --open\n' "$NODE_DIR" "$MNEMO_BIN" >"$SHORTCUT"
    chmod +x "$SHORTCUT"
  else
    mkdir -p "$HOME/.local/share/applications"
    SHORTCUT="$HOME/.local/share/applications/mnemo.desktop"
    cat >"$SHORTCUT" <<EOF
[Desktop Entry]
Type=Application
Name=Mnemo
Comment=Learning tools on top of your AI agent
Exec=env PATH=$NODE_DIR:/usr/bin:/bin $MNEMO_BIN --open
Terminal=true
Categories=Education;
EOF
  fi
fi

json_str() { if [ -n "$1" ]; then printf '"%s"' "$1"; else printf 'null'; fi; }
{
  printf '{\n  "installedAt": "%s",\n  "installer": "install.sh",\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf '  "shortcuts": ['
  sep=""
  for s in "$SHORTCUT" "$LINK"; do [ -n "$s" ] && { printf '%s"%s"' "$sep" "$s"; sep=", "; }; done
  printf '],\n  "portableNode": %s,\n' "$( [ "$PORTABLE" = 1 ] && json_str "$PORTABLE_NODE" || printf null)"
  printf '  "prefix": "%s"\n}\n' "$PREFIX"
} >"$MNEMO_HOME/install.json"

say ""
printf '\033[32mMnemo is installed.\033[0m Run: mnemo --open\n'
say "Check your setup any time with: mnemo doctor"

if [ "$LAUNCH" = 1 ]; then
  step "Starting Mnemo"
  set -- --open
  if [ "$TRUST" = 1 ]; then
    set -- "$@" --trust-local-https
  else
    say "Approve the certificate once with: mnemo trust-local-https"
    say "Open https://127.0.0.1:7443 after approval."
  fi
  nohup "$MNEMO_BIN" "$@" >"$MNEMO_HOME/mnemo.log" 2>&1 &
  say "    Running in the background (log: $MNEMO_HOME/mnemo.log)."
fi
