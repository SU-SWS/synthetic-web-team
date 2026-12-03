#!/usr/bin/env bash
# Builds the starting workspace: a real SWS project written by the plugin's own
# wizard, the site source kept beside this case, and a project-local sws CLI
# that is broken on purpose (it prints garbage on both streams and exits 2), so
# every hook takes its degraded path.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
plugin="$(cd "$here/../../../.." && pwd)"
node "$plugin/packages/wizard/bin/wizard.mjs" init . --json --editors claude-code \
  --answers '{"siteName":"Fixture Site","unit":"Fixture Unit"}' > /dev/null 2>&1
cp -R "$here/fixture/." .
cli=node_modules/@su-sws/synthetic-web-team/packages/cli/bin
mkdir -p "$cli"
cat > "$cli/sws.mjs" <<'JS'
process.stdout.write('this is not a report\n{ "half":');
process.stderr.write('sws: something went wrong\n');
process.exit(2);
JS
