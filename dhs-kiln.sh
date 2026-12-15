#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "Usage: $0 [deepseek-harness checkout] [project directory]"
  echo "Defaults: \$HOME/projects/deepseek-harness and the current directory."
  echo "Set KILN_DEV=1 to start the checkout's build instead of the installed profile copy."
}

if [[ ${1:-} == --help || ${1:-} == -h ]]; then
  usage
  exit 0
fi
if (( $# > 2 )); then
  usage >&2
  exit 2
fi
for executable in node pnpm; do
  if ! command -v "$executable" >/dev/null; then
    echo "$executable is required. Start the launcher under a supported Node version." >&2
    exit 1
  fi
done

kiln_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
dsh_dir=$(cd -- "${1:-$HOME/projects/deepseek-harness}" && pwd -P)
project=$(cd -- "${2:-$PWD}" && pwd -P)

# Both server processes use these paths after changing working directories.
absolute_path() {
  node -e '
    const path = process.argv[1];
    const { homedir } = require("node:os");
    const { join, resolve } = require("node:path");
    console.log(path.startsWith("~/") ? join(homedir(), path.slice(2)) : resolve(path));
  ' "$1"
}
DSH_HOME=$(absolute_path "${DSH_HOME:-$HOME/.dsh}")
KILN_DSH_TOKEN_FILE=$(absolute_path "${KILN_DSH_TOKEN_FILE:-$HOME/.config/kiln/dsh-token}")
export DSH_HOME KILN_DSH_TOKEN_FILE

dsh() (
  cd -- "$dsh_dir"
  pnpm dsh "$@"
)

dsh_built() (
  cd -- "$dsh_dir"
  [[ -f apps/cli/lib/bin.js && -f apps/web/dist/index.html ]] &&
    node --input-type=module -e '
      import { readClientBuildRecord, repositoryCommitHash } from "./scripts/client-build-environment.ts";
      const root = process.cwd();
      const record = readClientBuildRecord(root);
      if (record.environment.DSH_CLIENT_COMMIT_HASH !== repositoryCommitHash(root)) {
        throw new Error("DeepSeek Harness artifacts were built from a different commit.");
      }
    ' &&
    pnpm dsh --version
)

if ! dsh_built >/dev/null 2>&1; then
  echo "Building DeepSeek Harness in $dsh_dir"
  (
    cd -- "$dsh_dir"
    pnpm install
    pnpm run build
  )
  if ! dsh_built >/dev/null; then
    echo "DeepSeek Harness did not produce a complete, runnable Web build." >&2
    exit 1
  fi
fi

# The dsh profile owns the installed Kiln. The checkout is only for development.
modules=$DSH_HOME/profiles/web/node_modules/@f10-io
owner=$modules/kiln/dist/main.js
panel=$modules/kiln-dsh-panel/client.js
if [[ ${KILN_DEV:-0} == 1 ]]; then
  owner=$kiln_dir/dist/main.js
fi
resolved_port() {
  dsh --profile web --dump-config |
    (
      cd -- "$kiln_dir"
      node --input-type=module -e '
        import { readFileSync } from "node:fs";
        import { parse } from "yaml";
        const rows = parse(readFileSync(0, "utf8"), {
          customTags: [{ tag: "tag:yaml.org,2002:js", resolve: (value) => ({ expression: value }) }],
        });
        const plugin = rows.find((row) => row.name === "@f10-io/kiln-orchestrator/dsh-dashboard");
        const panel = rows.find((row) => row.name === "@f10-io/kiln-dsh-panel");
        if (!plugin || !panel) {
          console.log("missing");
        } else if (plugin.disabled === true) {
          throw new Error("Enable the Kiln dashboard plugin in the Web profile before launching it.");
        } else {
          const port = plugin.config?.port;
          if (!Number.isInteger(port) || port < 1 || port > 65535) {
            throw new Error("Configure the Kiln dashboard plugin with a numeric port from 1 to 65535.");
          }
          console.log(port);
        }
      '
    )
}

missing_install() {
  cat >&2 <<EOF
Kiln is not installed in the dsh Web profile at $DSH_HOME.
Install a fixed release:
  npx tsx "$kiln_dir/scripts/install-kiln-in-dsh.ts" "$dsh_dir" --package @f10-io/kiln-orchestrator@<version>
Or install this checkout for development:
  npx tsx "$kiln_dir/scripts/install-kiln-in-dsh.ts" "$dsh_dir" --checkout
This launcher does not build the checkout by itself.
EOF
  exit 1
}

if [[ ! -f $owner || ! -f $panel || ! -f $KILN_DSH_TOKEN_FILE ]]; then
  missing_install
fi
port=$(resolved_port)
if [[ $port == missing ]]; then
  missing_install
fi

scratch=$(mktemp -d)
: > "$scratch/kiln.log"
: > "$scratch/dsh.log"
kiln_pid=
dsh_pid=
cleanup() {
  local pid
  trap '' INT TERM
  for pid in "$dsh_pid" "$kiln_pid"; do
    if [[ -n $pid ]]; then kill -TERM -- "-$pid" 2>/dev/null || true; fi
  done
  for pid in "$dsh_pid" "$kiln_pid"; do
    if [[ -n $pid ]]; then wait "$pid" 2>/dev/null || true; fi
  done
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

wait_for_url() {
  local pid=$1 log=$2 pattern=$3 label=$4 url
  local deadline=$(( SECONDS + 60 ))
  until (( SECONDS >= deadline )); do
    url=$(sed -nE "$pattern" "$log")
    if [[ -n $url ]] && kill -0 "$pid" 2>/dev/null; then
      printf '%s\n' "$url"
      return
    fi
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "$label stopped during startup. See its output above." >&2
      return 1
    fi
    sleep 0.25
  done
  echo "Timed out waiting for $label to announce its URL." >&2
  return 1
}

copy_url() {
  local url=$1
  if [[ -n ${WAYLAND_DISPLAY:-} ]] && command -v wl-copy >/dev/null; then
    if printf '%s' "$url" | wl-copy; then return 0; fi
  fi
  if [[ -n ${DISPLAY:-} ]] && command -v xclip >/dev/null; then
    if printf '%s' "$url" | xclip -selection clipboard; then return 0; fi
  fi
  if command -v pbcopy >/dev/null; then
    printf '%s' "$url" | pbcopy
    return
  fi
  return 1
}

# Put each service in its own process group so stopping the launcher also
# stops children started by pnpm and the dashboard.
set -m
(
  cd -- "$project"
  exec node "$owner" dashboard --port "$port"
) > >(tee "$scratch/kiln.log") 2>&1 &
kiln_pid=$!
wait_for_url "$kiln_pid" "$scratch/kiln.log" 's#^.*Dashboard: (http://[^[:space:]]+).*#\1#p' Kiln >/dev/null

(
  cd -- "$dsh_dir"
  exec pnpm dsh web
) > >(tee "$scratch/dsh.log") 2>&1 &
dsh_pid=$!
url=$(wait_for_url "$dsh_pid" "$scratch/dsh.log" 's#^Kiln dashboard: (https?://[^[:space:]?#]+/kiln/)$#\1#p' 'DeepSeek Harness')
if copy_url "$url"; then
  printf 'Copied Kiln dashboard URL to the clipboard: %s\n' "$url"
else
  printf 'Open the Kiln dashboard at %s (clipboard unavailable).\n' "$url"
fi
echo "Sign in using the dsh Web URL first. Press Ctrl+C to stop both services."

wait -n "$kiln_pid" "$dsh_pid"
