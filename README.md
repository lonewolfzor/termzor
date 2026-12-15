# Termzor

Local **macOS** desktop app for day-to-day SSH work without living in a shell:
connect with your existing `~/.ssh/config`, browse a remote file tree, and live-tail logs.

Stack: **Electron + TypeScript + React + Vite** (`electron-vite`), `ssh2` for SSH/SFTP, `xterm.js` for auth prompts only.

## Requirements

- Node.js 20+ (22 recommended)
- OpenSSH client (`ssh`) on your `PATH`
- macOS is the primary target; Linux builds for CI/dev are supported

## Quick setup

```bash
git clone https://github.com/lonewolfzor/termzor.git
cd termzor
./scripts/setup.sh   # npm install + prints next steps
npm run dev
```

`scripts/setup.sh` checks Node 20+, `npm`, and `ssh`, then installs dependencies. Primary target is **macOS**; Linux works for local/demo (sample sshd needs `openssh-server` — see below).

## Run (macOS)

```bash
./scripts/setup.sh
npm run dev
```

1. In the **Target** box, type a Host alias from `~/.ssh/config` (e.g. `sample` or `ssh sample`).
2. Click **Connect**. Termzor resolves the host with `ssh -G` so **ProxyJump / ProxyCommand** and other OpenSSH settings apply as usual.
3. Expand the remote **$HOME** tree (SFTP).
4. **Open vs live-tail**
   - Double-click a normal text file → edit in a tab; **Save** / ⌘/Ctrl+S writes via SFTP (1 MiB limit; binary rejected).
   - Editor syntax highlighting (CodeMirror 6): **JavaScript/TypeScript**, **Python**, **Bash/shell**, **C**, **CSV**, plus light **JSON** / **ini/env/conf**. Other files stay plain text.
   - Double-click a log-like name (`*.log`, etc.) → live-tail with `tail -n 2000 -F`.
   - Compressed text (`.gz`, `.bz2`, `.xz`, `.zst`, `.br`): Termzor downloads, decompresses into a **session temp file**, then opens the inner text in the editor (read-only) or as a static log view when the name looks like a log (e.g. `app.log.gz`). Temp files are removed when the view ends / the SSH session disconnects. Archives like `.tar.gz` are not expanded.
   - Right-click any file → **Open / edit** or **Live tail**. Editor tabs have a **Live tail** button too.

5. Live-tail highlighting: open the toolbar **Highlight** menu for a rules table (keyword, case-sensitive, color, enable/disable, add/remove). Defaults include ERROR/WARN/WARNING/INFO/DEBUG; rules persist in `localStorage`. Keywords support glob `*` (plain words keep word-boundary matching). Matched lines show a **Copy** control; click to select, Shift/⌘-click to multi-select, then **Copy N selected**, right-click **Copy**, or ⌘/Ctrl+C (text selection also works via right-click).
6. **Filter** bar under the live-tail toolbar: type to show only matching lines (optional **Regex** / **Aa**). Without Regex, `*` is a glob wildcard. **Clear** or Esc resets. Copy/save operate on selection first; otherwise save exports the filtered view.
7. **Save to disk** on a live-tail tab writes selected lines (else text selection, else filtered/buffer) via a native save dialog.
8. **Shortcuts** under the left tree: bookmark common remote paths (per Host, `localStorage`). Click a shortcut to expand/jump the tree to that path.
9. **Tree filter + sort + Refresh** — “Filter names…” supports glob `*` (e.g. `*.log`); folders stay openable. **Sort** (Name / Modified newest-first / Last updated oldest-first like `ls -lrt` / Size; default Name; dirs first; persisted). **Refresh** reloads without collapsing folders.
10. **Tree roots** — after connect the tree lists remote `$HOME`, but you are not stuck there: **Up**, chips (`/`, `/etc`, `/var`, `/var/log`, Home), or type an absolute path + **Go**.
11. **Root mode** — off the main chrome by default. Enable **Show Root mode** under top-bar **Settings**; then the sidebar shows the red **ROOT MODE** control and escalate-command settings (default `sudo su`; **Reset** clears older `sudo -i` localStorage). Enabling Root opens a shell PTY for that command; live-tail uses plain `sudo -- tail`. Tree/SFTP stays as your login user.
12. **App logs** — top-bar **Logs** menu: copy recent diagnostics, export a `.log`, or open the log folder. Covers connect, SSH/ProxyJump presence, SFTP, tree, tail, and save/edit errors (secrets redacted).
13. **Multi-host sessions** — each **Connect** opens another host tab (status dot, Reconnect, × to close). Closing one session leaves the others running; editor/live-tail tabs stay per host.
14. **SFTP transfers + rename** — drop local files/folders onto a remote directory (or the tree root) to upload via SFTP (not SCP). Right-click **Download…** for files/folders (save / pick destination). Progress bar + **Cancel** appear above the micro-terminal. Right-click **Rename** (or F2) for files and folders.

Auth / Root-mode escalate prompts appear in the **micro-terminal** dock at the bottom.

## Sharing diagnostics when something fails

1. Reproduce the issue (connect, open a path, live-tail, save, etc.).
2. Click **Logs** in the top bar.
3. Prefer **Export logs…** and attach the file, or **Copy recent logs** into a bug report / chat.
4. **Open log folder** reveals the on-disk file under the Electron userData `logs/` directory (e.g. macOS `~/Library/Application Support/termzor/logs/termzor-app.log`).

The logger records info-level session events and errors. It does **not** write passphrases, auth responses, private key material, or full ProxyCommand strings that might embed credentials.

### Scripts

| Command | Purpose |
| --- | --- |
| `./scripts/setup.sh` | Install deps; print run / demo instructions |
| `npm run dev` | electron-vite development (HMR) |
| `npm run build` | Compile main / preload / renderer → `out/` |
| `npm run typecheck` | `tsc` for node + web projects |
| `npm run pack:mac` | Build installable macOS `.dmg` + `.app` → `release/` (run on macOS) |
| `npm run pack:mac:dir` | Unpackaged `.app` only → `release/mac*` (faster local check) |
| `npm run dist:mac` | Alias for `pack:mac` |
| `npm run demo:sshd` | Start local sample OpenSSH host (`Host sample`) |
| `npm run demo:sshd:stop` | Stop sample sshd + log grower |
| `npm run demo` | Start sample sshd, then `npm run dev` |

## Install on macOS (packaged app)

Build the distributable on a **Mac** (electron-builder needs macOS for `.dmg` / `.app`):

```bash
./scripts/setup.sh
npm run pack:mac
```

Artifacts land in `release/`:

- `Termzor-0.1.0-arm64.dmg` / `Termzor-0.1.0.dmg` — drag **Termzor** into **Applications**
- `mac/` or `mac-arm64/` — unpackaged `Termzor.app` (same build; also from `npm run pack:mac:dir`)

Open the `.dmg`, install to Applications, then launch Termzor. Closing the window **quits the app fully** (no Dock/tray keep-alive). The Dock / `.app` icon is the G7 mark in `build/icon.png` (1024×1024; electron-builder converts to `.icns` on macOS).

Unsigned local builds: macOS Gatekeeper may block the first open — right-click the app → **Open**, or clear quarantine with `xattr -cr /Applications/Termzor.app` after you trust the build. Code signing / notarization is not configured in this repo yet.

`npm run pack:mac` from Linux/CI is not supported for shipping; use `npm run build` / `typecheck` there.

## Local sample host (no jumpbox)

Cloud VMs and CI usually cannot reach a real bastion. Use the bundled **sample** host instead:

```bash
# once: OpenSSH server package (Linux)
sudo apt-get install -y openssh-server   # macOS: brew install openssh (or use system sshd)

npm run demo:sshd
# → listens on 127.0.0.1:2222 as user `sample`
# → adds Host sample to ~/.ssh/config
# → appends lines to /home/sample/logs/app.log every second

npm run dev
# Target box:  ssh sample
# Expand logs/ → double-click app.log → watch new lines via tail -n 2000 -F
```

`demo/start-sample-sshd.sh` creates the `sample` user, demo `$HOME` tree, a dedicated client key (`~/.ssh/termzor_sample_ed25519`), and a growing log. Stop with `npm run demo:sshd:stop`.

## How connect / jump works

- Target box → host alias (optional `ssh ` prefix stripped).
- Effective config from **system OpenSSH**: `ssh -G <alias>` (IdentityAgent, ProxyJump, etc.).
- **Agent**: Electron often lacks `SSH_AUTH_SOCK` when launched from Dock/Finder. Termzor restores it from `IdentityAgent`, env, macOS `launchctl getenv`, or a login shell — then passes it to ssh2 and to OpenSSH children.
- **ProxyJump**: tunnel via system `ssh -W host:port <alias>` (same jump/agent path as CLI). Plain `ProxyCommand` still uses the expanded command from `ssh -G`.
- Final-host auth uses the agent (and IdentityFiles only when needed / `IdentitiesOnly`).
- There are **no separate Termzor jump settings** — edit `~/.ssh/config` as you normally would.

If connect times out on a jump host that works in Terminal, check **Logs** for `agent source=` / `sock=no`, or start Termzor from a terminal so it inherits the agent.

### ProxyJump on Linux CI / headless VMs

Jump-aware connect needs a working OpenSSH client and network path to the bastion. Cloud/CI agents usually **cannot** reach your private jump hosts. Unit/typecheck and `npm run build` are the expected CI signal; end-to-end ProxyJump smoke is a **macOS (or VPN-connected) local** check.

## Thin v1 scope

**In**

- Connect target box + OpenSSH-config connect (jump-aware)
- Expandable remote tree rooted at `$HOME`
- Live-tail one log via SSH `tail -F`
- Multi-host session tabs + per-host file/log tabs
- Micro-terminal for auth

**Deferred**

- Drag-and-drop SFTP transfers
- journald / Docker log sources
- Full interactive shell / TUI
- Windows packaging

## Security notes

- Renderer has `nodeIntegration: false` and `contextIsolation: true`.
- All SSH/SFTP runs in the main process; renderer talks only through `window.termzor`.
- App diagnostics redact secrets; still avoid pasting logs from machines that may have put credentials in ProxyCommand stderr.
