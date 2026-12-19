#!/usr/bin/env bash
# One invocation per dedicated runner. No production connection or GitHub token required.
set -euo pipefail
umask 077
root=$(git rev-parse --show-toplevel)
sha=e2ba9eb7f0611464f981f5a48d6ee7ff16e1acc7
archive=$(realpath "${1:?pass the original release ZIP}")
out=$(realpath -m "${2:?pass a new evidence directory outside the repository}")
case "$out/" in "$root/"*) echo 'Use an external output directory' >&2; exit 1;; esac
test ! -e "$out"
git cat-file -e "$sha^{commit}"
test "$(git rev-parse "$sha^{tree}")" = 376650d51d35f0f9510bdba6502bf082aa50f227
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
bash "$root/docs/operations/verify-release.sh" "$archive"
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
assert.equal(r.appCommit,'e2ba9eb7f0611464f981f5a48d6ee7ff16e1acc7');
assert.equal(r.imageId,'sha256:1778afb94f2b5c2fd2b28ce7f3907ff6561bd172e4cda663d5751b721c120938');
assert.ok(r.counts.products>=460 && r.counts.materials>=230 && r.counts.inventory>=367);
assert.ok(r.resourceGate.healthy && r.resourceGate.verified && r.resourceGate.migrationDiskMeasured);
JS
date -u > "$out/finished-utc"
sha256sum "$out/soak.json" "$out/soak.json.postgres" "$out/runner.log" > "$out/report.sha256"
