#!/usr/bin/env bash
set -euo pipefail

# Run on an authorized disposable Linux host from the exact candidate checkout.
evidence=$(realpath "$1")
report=$(realpath -m "$2")
commit=$(git rev-parse HEAD)
test -z "$(git status --porcelain)"
(
  cd "$evidence"
  sha256sum --check SHA256SUMS
  docker image load --input manna-runtime-images.tar.gz
)
candidate="manna-phase2a6-candidate:$commit"
expected=$(node -p 'require(process.argv[1]).candidate.id' "$evidence/images.json")
test "$(docker image inspect --format '{{.Id}}' "$candidate")" = "$expected"
test -r /sys/fs/cgroup/cgroup.controllers
mkdir -p "$(dirname "$report")"

port=55438
secret=$(openssl rand -hex 24)
postgres=$(docker run -d --cpus 1 --memory 4g --memory-swap 4g \
  -e POSTGRES_USER=manna_perf -e POSTGRES_PASSWORD="$secret" -e POSTGRES_DB=manna_perf_admin \
  -p "127.0.0.1:$port:5432" postgres:18 -c max_connections=40)
finish() {
  docker inspect --format='oom={{.State.OOMKilled}} restarts={{.RestartCount}}' "$postgres" > "$report.postgres"
  docker rm -fv "$postgres" >/dev/null
}
trap finish EXIT
for attempt in $(seq 1 60); do
  if docker exec "$postgres" pg_isready -U manna_perf -d manna_perf_admin -h 127.0.0.1 >/dev/null 2>&1; then break; fi
  sleep 1
done
sudo systemd-run --quiet --wait --pipe --collect --uid="$(id -u)" --working-directory="$PWD" \
  -p SupplementaryGroups=docker -p MemoryAccounting=yes -p MemoryMax=2G -p MemorySwapMax=0 -p CPUQuota=100% \
  --setenv=PATH="$PATH" --setenv=MANNA_PERF_ISOLATED=1 --setenv=MANNA_MIGRATION_REHEARSAL=1 \
  --setenv=PERF_DATABASE_URL="postgresql://manna_perf:$secret@127.0.0.1:$port/manna_perf_admin" \
  --setenv=PERF_POSTGRES_CONTAINER="$postgres" \
  "$(command -v node)" scripts/performance/benchmark-readiness.js --runtime-comparison yes \
  --controlled-release yes --storage split --orders 25000 --jobs 96 --coverage extended \
  --seconds 36000 --memory-mib 2048 --cpu 1 --pg-memory-mib 4096 --pg-cpu 1 \
  --operator-memory-mib 2048 --operator-cpu 1 --release-image "$candidate" --output "$report"
test "$(docker inspect --format='oom={{.State.OOMKilled}} restarts={{.RestartCount}}' "$postgres")" = 'oom=false restarts=0'
