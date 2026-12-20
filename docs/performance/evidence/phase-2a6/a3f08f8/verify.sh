#!/usr/bin/env bash
# Offline validation only. Never load images or connect to a database here.
set -euo pipefail
zip=$(realpath "$1")
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
test "$(sha256sum < "$zip" | cut -d' ' -f1)" = 601c6ce698666a971c70e8b95aa155649de083bace05aa3c9b80054437e7db32
unzip -qq "$zip" -d "$tmp"
for f in images.json offline.json postgres.txt SHA256SUMS; do cmp "$f" "$tmp/$f"; done
(cd "$tmp" && sha256sum -c SHA256SUMS)
tar -xOzf "$tmp/manna-runtime-images.tar.gz" index.json > "$tmp/index.json"
node - "$tmp/index.json" <<'JS'
const assert = require('node:assert/strict');
const index = require(process.argv[2]);
const images = require('./images.json');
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
