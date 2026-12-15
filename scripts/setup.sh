#!/usr/bin/env bash
# Termzor — install deps and print how to run (macOS primary; Linux OK for demo).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

need() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "error: '$1' is required but was not found on PATH." >&2
    exit 1
  fi
}

need node
need npm
need ssh

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [[ "$NODE_MAJOR" -lt 20 ]]; then
  echo "error: Node.js 20+ required (found $(node -v))." >&2
  exit 1
fi

echo "==> Installing npm dependencies…"
npm install

OS="$(uname -s)"
cat <<EOF

Setup complete.

Run the app (macOS / Linux with a display):
  npm run dev

Connect with a Host from ~/.ssh/config (e.g. ssh sample or your jumpbox alias).

Optional local demo host (no real bastion):
  # Linux (cloud VM / CI):
  #   sudo apt-get install -y openssh-server
  # macOS: system OpenSSH is usually enough; brew install openssh if needed
  npm run demo:sshd
  npm run dev
  # Target: ssh sample  →  expand logs/ → app.log

Stop the demo host:
  npm run demo:sshd:stop

macOS installable build (run on a Mac):
  npm run pack:mac
  # → release/*.dmg  (drag Termzor into Applications)
  # → release/mac*/Termzor.app

Detected OS: ${OS}
Node: $(node -v)  npm: $(npm -v)
EOF
