#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
PID_FILE="${ROOT}/sshd.pid"
LOG_GROWER_PID="${ROOT}/log-grower.pid"

if [[ -f "$LOG_GROWER_PID" ]]; then
  kill "$(cat "$LOG_GROWER_PID")" 2>/dev/null || true
  rm -f "$LOG_GROWER_PID"
  echo "stopped log grower"
fi

if [[ -f "$PID_FILE" ]]; then
  sudo kill "$(cat "$PID_FILE")" 2>/dev/null || true
  rm -f "$PID_FILE"
  echo "stopped sample sshd"
else
  sudo pkill -f "sshd -f ${ROOT}/sshd_config" 2>/dev/null || true
  echo "no pid file; attempted pkill"
fi
