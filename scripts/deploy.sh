#!/usr/bin/env bash
# Pulls the explorer from GitHub and publishes it. Cron runs it every 5 minutes.
# Static files only: no build step, nothing runs on the server except this copy.
set -euo pipefail
REPO_DIR="${REPO_DIR:-/opt/explorer}"
WEB_DIR="${WEB_DIR:-/var/www/explorer}"
LOG="${LOG:-/var/log/explorer-deploy.log}"

cd "$REPO_DIR"
old=$(git rev-parse HEAD)
git fetch -q origin main
new=$(git rev-parse origin/main)
if [ "$old" = "$new" ] && [ "${1:-}" != "--force" ]; then exit 0; fi

git reset -q --hard origin/main
[ -f index.html ] && [ -f assets/app.js ] || { echo "$(date -u +%FT%TZ) $new missing files, NOT published" >> "$LOG"; git reset -q --hard "$old"; exit 1; }

rsync -a --delete --exclude '.git' --exclude 'scripts/' --exclude 'README.md' --exclude '.gitignore' "$REPO_DIR"/ "$WEB_DIR"/
find "$WEB_DIR" -type d -exec chmod 755 {} + ; find "$WEB_DIR" -type f -exec chmod 644 {} +
# cache-busting: browsers load the new CSS/JS after every publish
v=${new:0:7}
sed -i -E "s#(assets/app\.(css|js))(\?v=[^\"]*)?\"#\1?v=$v\"#g" "$WEB_DIR/index.html"
sed -i -E "s#from '\./(chains|net)\.js(\?v=[^']*)?'#from './\1.js?v=$v'#g" "$WEB_DIR/assets/app.js"
echo "$(date -u +%FT%TZ) published $old -> $new" >> "$LOG"

# keep the installed copy of this script current
if ! cmp -s "$REPO_DIR/scripts/deploy.sh" /usr/local/bin/explorer-deploy.sh; then
  install -m 755 "$REPO_DIR/scripts/deploy.sh" /usr/local/bin/explorer-deploy.sh
fi
