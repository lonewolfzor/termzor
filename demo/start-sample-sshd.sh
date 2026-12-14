#!/usr/bin/env bash
# Start a local OpenSSH sample host for Termzor demos (Host alias: sample).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$ROOT/.." && pwd)"
KEY_CLIENT="${HOME}/.ssh/termzor_sample_ed25519"
HOST_KEY="${ROOT}/ssh_host_ed25519_key"
PID_FILE="${ROOT}/sshd.pid"
LOG_GROWER_PID="${ROOT}/log-grower.pid"

need() { command -v "$1" >/dev/null || { echo "missing: $1" >&2; exit 1; }; }
need ssh-keygen
need sshd || need /usr/sbin/sshd
SSHD="$(command -v sshd || true)"
SSHD="${SSHD:-/usr/sbin/sshd}"

if ! id sample >/dev/null 2>&1; then
  echo "Creating user 'sample' (needs sudo)…"
  sudo useradd -m -d /home/sample -s /bin/bash sample
  sudo passwd -d sample >/dev/null
fi

# Demo home tree
sudo mkdir -p /home/sample/logs /home/sample/var/nested/deep /home/sample/etc /home/sample/.ssh
if [[ ! -f /home/sample/README.txt ]]; then
  echo 'Welcome to the Termzor sample host.' | sudo tee /home/sample/README.txt >/dev/null
fi
echo 'nested file' | sudo tee /home/sample/var/nested/deep/note.txt >/dev/null
echo 'config=demo' | sudo tee /home/sample/etc/app.conf >/dev/null
if [[ ! -s /home/sample/logs/app.log ]]; then
  sudo bash -c 'for i in $(seq 1 40); do echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) INFO seed line $i"; done > /home/sample/logs/app.log'
fi
echo 'rotated' | sudo tee /home/sample/logs/app.log.1 >/dev/null

mkdir -p "${HOME}/.ssh"
chmod 700 "${HOME}/.ssh"
if [[ ! -f "$KEY_CLIENT" ]]; then
  ssh-keygen -t ed25519 -f "$KEY_CLIENT" -N '' -C 'termzor-sample'
fi
sudo cp "${KEY_CLIENT}.pub" /home/sample/.ssh/authorized_keys
sudo chmod 700 /home/sample/.ssh
sudo chmod 600 /home/sample/.ssh/authorized_keys
sudo chmod 755 /home/sample
sudo chown -R sample:sample /home/sample

if [[ ! -f "$HOST_KEY" ]]; then
  ssh-keygen -t ed25519 -f "$HOST_KEY" -N '' -C 'termzor-demo-host'
fi
sudo chown root:root "$HOST_KEY"
sudo chmod 600 "$HOST_KEY"

# Ensure Host sample in ~/.ssh/config
touch "${HOME}/.ssh/config"
chmod 600 "${HOME}/.ssh/config"
if ! grep -qE '^Host[[:space:]]+sample$' "${HOME}/.ssh/config"; then
  cat >> "${HOME}/.ssh/config" <<EOF

# Termzor sample host (local demo sshd on :2222)
Host sample
  HostName 127.0.0.1
  Port 2222
  User sample
  IdentityFile ~/.ssh/termzor_sample_ed25519
  IdentitiesOnly yes
  StrictHostKeyChecking no
  UserKnownHostsFile /dev/null
EOF
  echo "Added Host sample to ~/.ssh/config"
fi

# Rewrite sshd_config HostKey/Pid paths for this checkout
cat > "${ROOT}/sshd_config" <<EOF
Port 2222
ListenAddress 127.0.0.1
Protocol 2
HostKey ${HOST_KEY}
PidFile ${PID_FILE}
AuthorizedKeysFile .ssh/authorized_keys
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
PermitRootLogin no
AllowUsers sample
Subsystem sftp internal-sftp
UsePAM no
StrictModes yes
PrintMotd no
EOF

sudo mkdir -p /run/sshd
sudo chmod 0755 /run/sshd

if [[ -f "$PID_FILE" ]] && sudo kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  echo "sample sshd already running (pid $(cat "$PID_FILE"))"
else
  sudo "$SSHD" -f "${ROOT}/sshd_config"
  echo "sample sshd started on 127.0.0.1:2222 (pid $(cat "$PID_FILE"))"
fi

# Growing log for live-tail demos
if [[ -f "$LOG_GROWER_PID" ]] && kill -0 "$(cat "$LOG_GROWER_PID")" 2>/dev/null; then
  echo "log grower already running (pid $(cat "$LOG_GROWER_PID"))"
else
  # Mixed levels so live-tail highlighting is easy to demo
  nohup bash -c '
    n=0
    while true; do
      n=$((n+1))
      case $((n % 10)) in
        0) lvl=ERROR ;;
        1|5) lvl=WARN ;;
        2) lvl=DEBUG ;;
        3) lvl=WARNING ;;
        *) lvl=INFO ;;
      esac
      echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $lvl demo event $RANDOM" >> /home/sample/logs/app.log
      sleep 1
    done
  ' >/dev/null 2>&1 &
  echo $! > "$LOG_GROWER_PID"
  # log file is owned by sample; grower runs as ubuntu — fix perms so append works
  sudo chmod 666 /home/sample/logs/app.log 2>/dev/null || true
  echo "log grower started (pid $(cat "$LOG_GROWER_PID")) → /home/sample/logs/app.log"
fi

echo
echo "Smoke:"
ssh -o BatchMode=yes -o ConnectTimeout=5 sample 'echo connected as $(whoami) home=$HOME; tail -n 2 logs/app.log'
echo
echo "In Termzor, Target:  ssh sample"
echo "Then open logs/app.log to live-tail."
