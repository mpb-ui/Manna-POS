#!/usr/bin/env bash
set -euo pipefail

case "$RUNTIME_PG_PROFILE" in
  wide) memory=4g; cpu=1; buffers=128MB ;;
  mid) memory=1g; cpu=0.5; buffers=64MB ;;
  small) memory=256m; cpu=0.1; buffers=32MB ;;
esac

modes=(split)
if [[ "$1" == pair ]]; then modes=(legacy split); fi
docker pull node:26.15.0-bookworm-slim
for storage in "${modes[@]}"; do
  output="${RUNTIME_OUTPUT_ROOT:-$RUNNER_TEMP/split-runtime}/$storage"
  mkdir -p "$output"
  source_dir="$GITHUB_WORKSPACE"
  if [[ "$storage" == legacy ]]; then source_dir="$RUNNER_TEMP/phase-2a2"; fi
  database="split-pg-$storage"
  trap 'docker rm -f "$database" >/dev/null 2>&1 || true' EXIT
  export PERF_POSTGRES_CONTAINER
  PERF_POSTGRES_CONTAINER=$(docker run -d --name "$database" --cpus "$cpu" --memory "$memory" --memory-swap "$memory" \
    -e POSTGRES_USER=manna_perf -e POSTGRES_PASSWORD=synthetic-runtime-only -e POSTGRES_DB=manna_perf_admin \
    -p 127.0.0.1:55434:5432 postgres:18 -c "shared_buffers=$buffers" -c max_connections=24)
  for attempt in $(seq 1 160); do
    if docker exec "$database" pg_isready -U manna_perf -d manna_perf_admin -h 127.0.0.1 >/dev/null 2>&1; then break; fi
    sleep 1
  done
  NODE_OPTIONS=--max-old-space-size=4608 node scripts/performance/benchmark-readiness.js \
    --runtime-comparison yes --storage "$storage" --source "$source_dir" --orders "$RUNTIME_ORDERS" \
    --jobs "$RUNTIME_ACTIVE" --seconds "$RUNTIME_SECONDS" --write-interval "$RUNTIME_INTERVAL" \
    --memory-mib "${RUNTIME_APP_MEMORY:-512}" --cpu "${RUNTIME_APP_CPU:-0.5}" \
    --coverage extended --master-samples 20 --idle 5 --recovery 8 --output "$output/runtime.json" \
    2>&1 | tee "$output/runner.log" || true
  docker inspect --format 'oom={{.State.OOMKilled}} restart={{.RestartCount}} memory={{.HostConfig.Memory}} cpu={{.HostConfig.NanoCpus}}' \
    "$database" | tee "$output/postgres.txt"
  docker exec "$database" sh -c 'cat /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory.events /sys/fs/cgroup/cpu.stat' \
    | tee -a "$output/postgres.txt" || true
  docker rm -f "$database" >/dev/null
  trap - EXIT
done

