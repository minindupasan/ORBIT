#!/usr/bin/env bash
# Publish the committed firmware/ folder to the public ORBIT-firmware repo.
# Only firmware/ is sent; pcb/, studio/ and everything else stay private.
#
#   scripts/publish-firmware.sh "Describe what changed"
set -euo pipefail

msg="${1:?usage: scripts/publish-firmware.sh \"commit message\"}"
remote_url="https://github.com/minindupasan/ORBIT-firmware.git"

cd "$(git rev-parse --show-toplevel)"
git remote get-url firmware >/dev/null 2>&1 || git remote add firmware "$remote_url"

tree=$(git rev-parse HEAD:firmware)
git fetch -q firmware main
if [ "$(git rev-parse FETCH_HEAD^{tree})" = "$tree" ]; then
  echo "ORBIT-firmware is already up to date."
  exit 0
fi

commit=$(git commit-tree "$tree" -p FETCH_HEAD -m "$msg")
git push firmware "$commit:main"
echo "Published firmware/ from $(git rev-parse --short HEAD) to ORBIT-firmware."
