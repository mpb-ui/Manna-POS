#!/usr/bin/env bash
# One detached run on an isolated, disposable Linux host.
set -euo pipefail
umask 077
root=$(git rev-parse --show-toplevel)
cd "$root"
archive=$(realpath "${1:?original ZIP required}")
out=$(realpath -m "${2:?new external evidence directory required}")
[[ -f "$archive" && ! -e "$out" && -d "$(dirname "$out")" ]]
case "$out/" in "$root/"*) echo 'Use a directory outside the checkout' >&2; exit 1;; esac
test -z "$(git status --porcelain)"
test -d /run/systemd/system
sudo -n true
# A fixed unit name prevents concurrent submissions. No restart or resume.
sudo -n systemd-run --unit=manna-validation-shift --uid="$(id -u)" \
  --working-directory="$root" --setenv=PATH="$PATH" --setenv=HOME="$HOME" \
  -p Restart=no -p RemainAfterExit=yes -p UMask=0077 -p SupplementaryGroups=docker \
  /bin/bash "$root/docs/operations/phase-2a6-soak.sh" "$archive" "$out"
