#!/usr/bin/env bash
set -euo pipefail

release_commit=$1
evidence_dir=$(realpath -m "$2")
fallback_commit=c7c8fc4df6b9c3f260c31ab88ab90382941c5187
[[ "$release_commit" =~ ^[a-f0-9]{40}$ ]]
git merge-base --is-ancestor "$fallback_commit" "$release_commit"
mkdir -p "$evidence_dir"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
docker pull node:26.15.0-bookworm-slim
base=$(docker image inspect --format '{{index .RepoDigests 0}}' node:26.15.0-bookworm-slim)
[[ "$base" =~ ^node@sha256:[a-f0-9]{64}$ ]]
for kind in candidate fallback; do
  commit=$release_commit
  if [[ "$kind" == fallback ]]; then commit=$fallback_commit; fi
  context="$work/$kind"
  mkdir "$context"
  git archive "$commit" | tar -x -C "$context"
  docker build --build-arg NODE_BASE="$base" --build-arg MANNA_COMMIT="$commit" \
    --file scripts/operations/Dockerfile.release --tag "manna-phase2a6-$kind:$commit" "$context"
done
candidate="manna-phase2a6-candidate:$release_commit"
fallback="manna-phase2a6-fallback:$fallback_commit"
docker image save "$candidate" "$fallback" | gzip -n > "$evidence_dir/manna-runtime-images.tar.gz"
(
  cd "$evidence_dir"
  sha256sum manna-runtime-images.tar.gz > SHA256SUMS
)
node --input-type=module - "$base" "$candidate" "$fallback" > "$evidence_dir/images.json" <<'JS'
import { execFileSync } from 'node:child_process';
const [base,candidate,fallback]=process.argv.slice(2);
function describe(ref) {
  const [image]=JSON.parse(execFileSync('docker',['image','inspect',ref],{encoding:'utf8'}));
  return {ref,id:image.Id,commit:image.Config.Labels['org.opencontainers.image.revision'],platform:image.Os+'/'+image.Architecture};
}
console.log(JSON.stringify({base,candidate:describe(candidate),fallback:describe(fallback)},null,2));
JS
