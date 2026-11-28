#!/bin/sh
# Set up Mnemo and its HTTPS endpoint using Docker Compose.
set -eu

help() {
  cat <<'EOF'
Usage: sh install/home-server.sh --host <hostname-or-ipv4> [--local | --public]
       sh install/home-server.sh [--dry-run]
       sh install/home-server.sh --ca

Local mode is the default. It uses a private certificate authority for trusted LAN devices.
Public mode requires a public DNS name pointing at this server and reachable TCP port 443.
Run the command again with no arguments to update an existing install.
EOF
}

die() { printf '%s\n' "$*" >&2; exit 1; }

root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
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

[ -f "$root/compose.yaml" ] || die "Run this script from a Mnemo checkout."

if [ -f "$config" ]; then
  saved_host=$(sed -n 's/^MNEMO_SERVER_HOST=//p' "$config")
  saved_mode=$(sed -n 's/^MNEMO_TLS_MODE=//p' "$config")
  [ -n "$saved_host" ] && [ -n "$saved_mode" ] || die "Missing host or TLS mode in $config."
  [ -z "$host" ] || [ "$host" = "$saved_host" ] || die "$config already sets a different host."
  [ -z "$mode" ] || [ "$mode" = "$saved_mode" ] || die "$config already sets a different TLS mode."
  host=$saved_host
  mode=$saved_mode
fi

[ -n "$host" ] || die "Supply --host with the server hostname or LAN IPv4 address."
case "$host" in
  *[!a-z0-9.-]*|.*|*.|*..*|-*|*-) die "Use a lowercase hostname or IPv4 address without a URL, port, or path." ;;
esac

mode=${mode:-local}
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
  die "Install Docker with the Compose plugin first."

compose() {
  docker compose --project-directory "$root" --env-file "$config" "$@"
}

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

printf 'Mnemo endpoint: https://%s\n' "$host"
printf 'Use MNEMO_PASSWORD from %s for your first login.\n' "$config"
if [ "$mode" = local ]; then
  printf 'Export the public root certificate with: sh install/home-server.sh --ca > mnemo-root.crt\n'
  printf 'Install that certificate as a trusted root on your devices before opening the link.\n'
else
  printf 'Caddy will obtain and renew the certificate once public DNS and TCP port 443 are reachable.\n'
fi
