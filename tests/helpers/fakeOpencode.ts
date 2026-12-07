// A harmless fake `opencode` for the native-sandbox run tests. Like the real
// CLI, `opencode run` keeps the session in its own store under `$HOME`
// (OpenCode's SQLite database lives in `~/.local/share/opencode`) and prints
// the run as `--format json` events; `opencode session export <id>` prints
// that session's JSON to stdout, so Sandcastle captures it by redirecting the
// export to a file inside the sandbox. `opencode session import <file>` reads
// one back, as a resume does. It commits the prompt, then reports done.

export const FAKE_OPENCODE_SESSION_ID = "ses_fake_native";

export const FAKE_OPENCODE = `#!/bin/sh
store="$HOME/.local/share/opencode/sessions"
case "$1" in
  run)
    for prompt; do :; done
    mkdir -p "$store"
    printf '%s\\n' '{"info":{"id":"${FAKE_OPENCODE_SESSION_ID}","title":"fake-opencode-marker"},"messages":[]}' > "$store/${FAKE_OPENCODE_SESSION_ID}.json"
    printf '%s\\n' "$prompt" > agent.txt
    git add agent.txt
    git commit -qm "agent commit"
    printf '%s\\n' '{"type":"step_start","sessionID":"${FAKE_OPENCODE_SESSION_ID}","part":{"type":"step-start"}}'
    printf '%s\\n' '{"type":"text","sessionID":"${FAKE_OPENCODE_SESSION_ID}","part":{"type":"text","text":"Done. <promise>COMPLETE</promise>"}}'
    ;;
  session)
    case "$2" in
      export)
        if [ ! -f "$store/$3.json" ]; then
          echo "Session not found: $3" >&2
          exit 1
        fi
        cat "$store/$3.json"
        ;;
      import)
        mkdir -p "$store"
        id=$(sed -n 's/.*"id":"\\([^"]*\\)".*/\\1/p' "$3" | head -n 1)
        if [ -z "$id" ]; then
          echo "fake opencode: import needs a session id" >&2
          exit 1
        fi
        cp "$3" "$store/$id.json"
        ;;
      *)
        echo "fake opencode: unsupported session command $2" >&2
        exit 1
        ;;
    esac
    ;;
  *)
    echo "fake opencode: unsupported command $1" >&2
    exit 1
    ;;
esac
`;
