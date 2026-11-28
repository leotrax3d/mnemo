#!/bin/sh
# Set up Mnemo and its HTTPS endpoint using Docker Compose.
set -eu

help() {
  cat <<'EOF'
Usage: sh install/home-server.sh [--host <hostname-or-ipv4>] [--local | --public] [--dry-run]
       sh install/home-server.sh --ca

Local mode is the default. It can detect the IPv4 address on a single-LAN server.
Public mode requires a public DNS name pointing at this server and reachable TCP port 443.
Run the command again with no arguments to update an existing install.
EOF
}

die() { printf '%s\n' "$*" >&2; exit 1; }

checkout=""
if [ -f "$0" ]; then
  candidate=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd -P)
  if [ -f "$candidate/compose.yaml" ] && [ -f "$candidate/install/Caddyfile" ]; then
    checkout=$candidate
  fi
fi
root=${checkout:-${MNEMO_HOME_SERVER_DIR:-${XDG_DATA_HOME:-"$HOME/.local/share"}/mnemo-server}}
case "$root" in
  /*) ;;
  *) die "Use an absolute path for MNEMO_HOME_SERVER_DIR." ;;
esac
config="$root/.env.mnemo"
host=""
mode=""
dry=0
ca=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --host)
      [ "$#" -ge 2 ] || die "Supply a hostname or IPv4 address after --host."
      host=$2
      shift
      ;;
    --local|--public) mode=${1#--} ;;
    --dry-run) dry=1 ;;
    --ca) ca=1 ;;
    --help|-h) help; exit 0 ;;
    *) die "Unknown option $1. Run with --help." ;;
  esac
  shift
done

[ ! -L "$config" ] || die "$config must be a regular file."

if [ -f "$config" ]; then
  saved_host=$(sed -n 's/^MNEMO_SERVER_HOST=//p' "$config")
  saved_mode=$(sed -n 's/^MNEMO_TLS_MODE=//p' "$config")
  [ -n "$saved_host" ] && [ -n "$saved_mode" ] || die "Missing host or TLS mode in $config."
  [ -z "$host" ] || [ "$host" = "$saved_host" ] || die "$config already sets a different host."
  [ -z "$mode" ] || [ "$mode" = "$saved_mode" ] || die "$config already sets a different TLS mode."
  host=$saved_host
  mode=$saved_mode
fi

guess_local_host() {
  if command -v ip >/dev/null 2>&1; then
    ip -o -4 addr show up scope global 2>/dev/null | awk '
      $2 !~ /^(docker[0-9]*|lo|br-|veth|tailscale|wg[0-9]*|utun|tun|tap|virbr)/ {
        split($4, address, "/")
        print address[1]
      }' | sort -u
  elif command -v ifconfig >/dev/null 2>&1; then
    ifconfig -a 2>/dev/null | awk '
      /^[^[:space:]]/ { excluded = ($1 ~ /^(lo|docker|bridge|br-|veth|tailscale|wg|utun|tun|tap|virbr)/) }
      $1 == "inet" && !excluded { sub(/^addr:/, "", $2); print $2 }' | sort -u
  fi
}

mode=${mode:-local}
if [ -z "$host" ] && [ "$mode" = local ] && [ "$ca" = 0 ]; then
  host=$(guess_local_host)
fi
[ -n "$host" ] || die "Supply --host with the server hostname or LAN IPv4 address."
case "$host" in
  *[!a-z0-9.-]*|.*|*.|*..*|-*|*-) die "Supply one lowercase hostname or LAN IPv4 address with --host." ;;
esac

case "$mode" in
  local) ;;
  public)
    case "$host" in
      *.localhost|*.local|*.internal|*.home.arpa|*.test|*.invalid|*.example)
        die "Public mode requires a public DNS name."
        ;;
    esac
    case "$host" in
      *[!0-9.]*.*|*.*[!0-9.]*) ;;
      *) die "Public mode requires a public DNS name." ;;
    esac
    ;;
  *) die "Use local or public TLS mode." ;;
esac

if [ "$ca" = 1 ]; then
  [ "$dry" = 0 ] && [ -f "$config" ] && [ "$mode" = local ] ||
    die "The root certificate is available after starting a local-mode installation."
fi

if [ "$dry" = 1 ]; then
  printf 'HTTPS endpoint: https://%s (%s TLS)\n' "$host" "$mode"
  printf 'Dry run: no settings or containers changed.\n'
  exit 0
fi

command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1 ||
  die "Install Docker with the Compose plugin first: https://docs.docker.com/engine/install/"
docker info --format '{{.ServerVersion}}' >/dev/null 2>&1 ||
  die "Start Docker and check that your user can access it before running this command."

if [ -n "$checkout" ]; then
  deployment=$checkout
  # Preserve the name and volumes of existing Compose installs from a checkout.
  compose() {
    docker compose --project-directory "$deployment" -f "$deployment/compose.yaml" --env-file "$config" "$@"
  }
else
  (umask 077; mkdir -p "$root")
  root=$(CDPATH='' cd -- "$root" && pwd -P)
  config="$root/.env.mnemo"
  project="mnemo-$(printf '%s' "$root" | cksum | cut -d' ' -f1)"
  pointer="$root/.active-deployment"
  if [ "$ca" = 1 ]; then
    [ -f "$pointer" ] && [ ! -L "$pointer" ] || die "Run the home-server installer first."
    active=$(cat "$pointer")
    case "$active" in
      *[!a-zA-Z0-9-]*) die "Invalid active deployment name." ;;
      deploy-*) ;;
      *) die "Invalid active deployment name." ;;
    esac
    deployment="$root/$active"
    [ ! -L "$deployment" ] || die "The active deployment must be a regular directory."
  else
    command -v curl >/dev/null 2>&1 && command -v tar >/dev/null 2>&1 ||
      die "The standalone installer needs curl and tar."
    deployment=$(mktemp -d "$root/deploy-XXXXXXXX")
    archive="$deployment/source.tar.gz"
    curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
      'https://github.com/leotrax3d/mnemo/archive/refs/heads/main.tar.gz' --output "$archive"
    tar -xzf "$archive" -C "$deployment" --strip-components=1
    rm -f "$archive"
  fi
  [ -f "$deployment/compose.yaml" ] && [ ! -L "$deployment/compose.yaml" ] &&
    [ -f "$deployment/install/Caddyfile" ] && [ ! -L "$deployment/install/Caddyfile" ] ||
    die "The official archive did not contain the Mnemo deployment files."
  compose() {
    docker compose --project-name "$project" --project-directory "$deployment" \
      -f "$deployment/compose.yaml" --env-file "$config" "$@"
  }
fi

# Compose gives exported variables priority over its env file. Keep one authoritative config.
unset MNEMO_SERVER_HOST MNEMO_TLS_MODE MNEMO_PASSWORD

if [ "$ca" = 1 ]; then
  compose exec -T https cat /data/caddy/pki/authorities/local/root.crt
  exit 0
fi

if [ ! -f "$config" ]; then
  password=$(od -An -N 24 -tx1 /dev/urandom | tr -d '[:space:]')
  [ "${#password}" -eq 48 ] || die "Could not generate a login password."
  (
    umask 077
    set -C
    printf 'MNEMO_SERVER_HOST=%s\nMNEMO_TLS_MODE=%s\nMNEMO_PASSWORD=%s\n' "$host" "$mode" "$password" >"$config"
  )
fi

compose config --quiet
compose build mnemo
# Use the newly built command with the existing volume without replacing the running app yet.
compose run --rm --no-deps --entrypoint sh mnemo -c '
  entries=$(ls -A /data) || exit 1
  if [ -n "$entries" ]; then exec mnemo backup --before-update; fi
'
compose up -d

if [ -z "$checkout" ]; then
  pending=$(mktemp "$root/.active-deployment.XXXXXXXX")
  printf '%s\n' "$(basename "$deployment")" >"$pending"
  mv -f "$pending" "$pointer"
fi

printf 'Mnemo endpoint: https://%s\n' "$host"
printf 'Use MNEMO_PASSWORD from %s for your first login.\n' "$config"
if [ "$mode" = local ]; then
  if [ -n "$checkout" ]; then
    printf 'Export the public root certificate with: sh install/home-server.sh --ca > mnemo-root.crt\n'
  else
    printf '%s\n' 'Export the public root certificate with:'
    printf '%s\n' 'curl -fsSL https://raw.githubusercontent.com/leotrax3d/mnemo/main/install/home-server.sh | sh -s -- --ca > mnemo-root.crt'
  fi
  printf 'Install that certificate as a trusted root on your devices before opening the link.\n'
else
  printf 'Caddy will obtain and renew the certificate once public DNS and TCP port 443 are reachable.\n'
fi
