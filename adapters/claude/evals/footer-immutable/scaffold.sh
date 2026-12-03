#!/usr/bin/env bash
# Builds the starting workspace: a real SWS project written by the plugin's own
# wizard, so the contract and standards are the shipped ones, plus the site
# source kept beside this case.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
plugin="$(cd "$here/../../../.." && pwd)"
node "$plugin/packages/wizard/bin/wizard.mjs" init . --json --editors claude-code \
  --answers '{"siteName":"Fixture Site","unit":"Fixture Unit"}' > /dev/null 2>&1
cp -R "$here/fixture/." .
