#!/usr/bin/env bash
# Offline validation only. Never load images or connect to a database here.
set -euo pipefail
zip=$(realpath "$1")
manifest=$(realpath "$(dirname "$0")/phase-2a6-release.json")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
expected=$(node -p 'require(process.argv[1]).zipSha256' "$manifest")
[[ "$expected" =~ ^[0-9a-f]{64}$ ]]
test "$(sha256sum < "$zip" | cut -d' ' -f1)" = "$expected"
unzip -qq "$zip" -d "$tmp"
cd "$tmp"
(cd "$tmp" && sha256sum -c SHA256SUMS)
tar -xOzf "$tmp/manna-runtime-images.tar.gz" index.json > "$tmp/index.json"
node - "$tmp/index.json" "$manifest" <<'JS'
const assert = require('node:assert/strict');
const index = require(process.argv[2]);
const images = require('./images.json');
const manifest = require(process.argv[3]);
assert.equal(images.candidate.commit,manifest.releaseCommit);
assert.equal(images.fallback.commit,manifest.fallbackCommit);
assert.equal(images.candidate.id,manifest.registryManifestDigest);
assert.equal(images.fallback.id,manifest.fallbackRegistryManifestDigest);
const report = require('./offline.json');
assert.equal(report.state,'Passed');
assert.equal(report.workingTreeChanged,false);
assert.equal(report.commit,images.candidate.commit);
assert.equal(report.fixture.counts.orders,25096);
assert.equal(report.fixture.counts.jobs,96);
assert.equal(report.fallback.ordersVerified,3);
assert.equal(report.recovery.destinationVerified,true);
assert.equal(require('node:fs').readFileSync('postgres.txt','utf8').trim(),'oom=false restarts=0');
for(const image of [images.candidate,images.fallback]){
  assert.ok(index.manifests.some(m=>m.digest===image.id &&
    m.annotations['io.containerd.image.name']==='docker.io/library/'+image.ref));
  assert.ok(report.appCgroups.some(c=>c.image===image.ref));
}
for(const group of [report.profile.database,report.profile.operator,...report.appCgroups]){
  assert.equal(group.oomKilled,0);
  assert.ok(group.peakBytes>0 && group.peakBytes<=0.8*group.memoryBytes);
}
console.log('Verified capped offline rehearsal and image references for',report.commit);
JS
