#!/usr/bin/env bash
# One invocation per dedicated runner. No production connection or GitHub token required.
set -euo pipefail
umask 077
root=$(git rev-parse --show-toplevel)
sha=a3f08f807057cbff04ece7d8676861421daa1936
archive=$(realpath "${1:?pass the original release ZIP}")
out=$(realpath -m "${2:?pass a new evidence directory outside the repository}")
case "$out/" in "$root/"*) echo 'Use an external output directory' >&2; exit 1;; esac
test ! -e "$out"
git cat-file -e "$sha^{commit}"
test "$(git rev-parse "$sha^{tree}")" = 6f92040203fc31ce641956445149ef87cbf7b33f
for cmd in node npm docker systemd-run unzip sudo; do command -v "$cmd" >/dev/null || { echo "Missing $cmd" >&2; exit 1; }; done
test "$(node -v)" = v26.15.0
test "$(uname -m)" = x86_64
test -d /run/systemd/system
grep -qw memory /sys/fs/cgroup/cgroup.controllers
grep -qw cpu /sys/fs/cgroup/cgroup.controllers
test "$(nproc)" -ge 4
test "$(awk '/MemTotal/ {print $2}' /proc/meminfo)" -ge 15728640
test "$(docker info --format '{{.CgroupVersion}}')" = 2
sudo -n true
for location in "$(dirname "$out")" "$(docker info --format '{{.DockerRootDir}}')"; do
  test "$(df -PB1 "$location" | awk 'END{print $4}')" -ge 20000000000
done
bash "$root/docs/performance/evidence/phase-2a6/a3f08f8/verify.sh" "$archive"
mkdir "$out"
unzip -q "$archive" -d "$out/images"
git worktree add --detach "$out/candidate" "$sha"
cd "$out/candidate"
echo '08c6522675a3027d29ab76af49297dd70a5d3045fdd15493ef1a1e19c858234e  scripts/operations/run-release-soak.sh' | sha256sum -c -
npm ci
cp "$root/docs/operations/soak-fixture.mjs" "$out/soak.json.fixture.mjs"
MANNA_PERF_ISOLATED=1 node --import "$out/soak.json.fixture.mjs" "$root/docs/operations/soak-fixture-check.mjs" | tee "$out/fixture.log"
# Adjust only the synthetic input dimensions. Keep the image, load and time unchanged.
sed 's/--orders 25000 --jobs 96 /--orders 25000 --jobs 96 --products 460 --materials 230 /;s| scripts/performance/benchmark-readiness.js | --import "$2.fixture.mjs" scripts/performance/benchmark-readiness.js |' scripts/operations/run-release-soak.sh > "$out/launch.sh"
grep -q -- '--products 460 --materials 230' "$out/launch.sh"
grep -q -- '--import "[$]2.fixture.mjs"' "$out/launch.sh"
bash -n "$out/launch.sh"
mkdir "$out/started"
date -u > "$out/started/utc"
bash "$out/launch.sh" "$out/images" "$out/soak.json" 2>&1 | tee "$out/runner.log"
node - "$out/soak.json" <<'JS'
const assert=require('node:assert/strict'), r=require(process.argv[2]);
assert.equal(r.status,'Success');
assert.equal(r.schedule.mixedSeconds,36000);
assert.ok(r.phases.mixed.endAt-r.phases.mixed.startAt>=36000000);
assert.equal(r.scheduleRequired['project-status'],2000);
assert.equal(r.scheduleRequired.pic,2000);
assert.equal(r.scheduleRequired.payment,2000);
assert.ok(Object.values(r.missed).every(n=>n===0));
assert.equal(r.appCommit,'a3f08f807057cbff04ece7d8676861421daa1936');
assert.equal(r.imageId,'sha256:87fee1c71403a6da638d5d1f8ab83b181eae41424103f87a43f1ff5dfb04e17c');
assert.ok(r.counts.products>=460 && r.counts.materials>=230 && r.counts.inventory>=367);
assert.ok(r.resourceGate.healthy && r.resourceGate.verified && r.resourceGate.migrationDiskMeasured);
JS
date -u > "$out/finished-utc"
sha256sum "$out/soak.json" "$out/soak.json.postgres" "$out/runner.log" > "$out/report.sha256"
