#!/usr/bin/env bash
# Fresh isolated runner only. Input is the original ZIP, transferred over SSH.
set -euo pipefail
umask 077
cd "$(git rev-parse --show-toplevel)"
archive=$(realpath "${1:?path to release ZIP}")
out=$(realpath -m "${2:?new external evidence path}")
test -f "$archive"
test ! -e "$out"
test -z "$(git status --porcelain)"
test "$(uname -m)" = x86_64
test "$(nproc)" -ge 4
test "$(awk '/MemTotal/ {print $2}' /proc/meminfo)" -ge 15728640
test -d /run/systemd/system
sudo -n true
test "$(docker info --format '{{.CgroupVersion}}')" = 2
# GitHub's archived images use the containerd image store. Verify before starting.
docker info --format '{{json .DriverStatus}}' | grep -q 'io.containerd.snapshotter.v1'
for tool in git tar unzip npm openssl systemd-run; do command -v "$tool" >/dev/null; done
if [[ $(node --version 2>/dev/null || true) != v26.15.0 ]]; then
  runtime=$(mktemp -d "$HOME/shift-node.XXXXXX")
  npm install --no-audit --no-fund --prefix "$runtime" node@26.15.0
  export PATH="$runtime/node_modules/.bin:$PATH"
fi
test "$(node -v)" = v26.15.0
docker pull postgres:18
bash docs/operations/start-shift.sh "$archive" "$out"
