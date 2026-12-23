#!/usr/bin/env bash
# Full milestone gate: static checks, build, then two consecutive capture + critic passes.
#   npm run verify                 everything
#   npm run verify -- --no-critic  skip the vision critic, one capture pass
set -euo pipefail
cd "$(dirname "$0")/.."

passes=2
critic=1
if [[ "${1:-}" == "--no-critic" ]]; then passes=1; critic=0; fi

npm run -s check
npm run -s spec -- --check
npm run -s build

for ((i = 1; i <= passes; i++)); do
  echo "== capture pass $i of $passes"
  npm run -s capture -- --out "renders/pass_$i"
  if ((critic)); then npm run -s critic -- --captures "renders/pass_$i"; fi
done
echo "verify passed"
