#!/usr/bin/env bash
# Local WordPress for the real-cloud QA scripts (api-test.mjs, admin-e2e.mjs, agents-e2e.mjs, flows-sync/onboarding):
# PHP's built-in server + the SQLite Database Integration plugin, the plugin installed from this repo, on :8080.
#   bash cloud/qa/wp-env/setup.sh [/path/to/wordpress-core-with-sqlite-dropin]
# Creates /home/claude/wptest/wp (the path the QA scripts expect), admin / AdminPass123!, pretty permalinks, the
# /systems/pos/ page with the shortcodes, a mail log (wp-content/mail.log) instead of real email, and
# /home/claude/wptest/wpset.php (SQL / settings helper used by the scripts). Re-run to refresh the plugin copy.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; REPO="$(cd "$HERE/../../.." && pwd)"
BASE_DIR=/home/claude/wptest; WP="$BASE_DIR/wp"; CORE="${1:-$BASE_DIR/site}"
CLI="php $BASE_DIR/wp-cli.phar --allow-root --path=$WP"   # disposable local test site in the sandbox
[ -f "$BASE_DIR/wp-cli.phar" ] || curl -fsSL -o "$BASE_DIR/wp-cli.phar" https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar
if [ ! -f "$WP/wp-config.php" ]; then
  mkdir -p "$WP"; cp -a "$CORE/." "$WP/"
  rm -rf "$WP/wp-content/database" "$WP/wp-content/uploads" "$WP"/wp-content/mu-plugins/* "$WP"/*.html
  find "$WP/wp-content/plugins" -mindepth 1 -maxdepth 1 ! -name sqlite-database-integration ! -name index.php ! -name akismet ! -name hello.php -exec rm -rf {} +
  mkdir -p "$WP/wp-content/database" "$WP/wp-content/uploads" "$WP/wp-content/mu-plugins"
  grep -q WP_HOME "$WP/wp-config.php" || sed -i "s#^\$table_prefix = 'wp_';#\$table_prefix = 'wp_';\ndefine( 'WP_HOME', 'http://127.0.0.1:8080' );\ndefine( 'WP_SITEURL', 'http://127.0.0.1:8080' );\ndefine( 'PPC_ETIMS_SANDBOX_URL', 'http://127.0.0.1:8089/etims-api/' );#" "$WP/wp-config.php"
  $CLI core install --url=http://127.0.0.1:8080 --title="Pentarch POS Cloud test" --admin_user=admin --admin_password='AdminPass123!' --admin_email=admin@example.com --skip-email
  $CLI rewrite structure '/%postname%/'
fi
cp "$HERE/mail-log.php" "$WP/wp-content/mu-plugins/mail-log.php"
cp "$HERE/wpset.php" "$BASE_DIR/wpset.php"; cp "$HERE/router.php" "$BASE_DIR/router-wp.php"
rm -rf "$WP/wp-content/plugins/pentarch-pos-cloud"; cp -a "$REPO/cloud/pentarch-pos-cloud" "$WP/wp-content/plugins/"
$CLI plugin activate pentarch-pos-cloud
if ! $CLI post list --post_type=page --name=pos --field=ID | grep -q .; then
  P=$($CLI post create --post_type=page --post_status=publish --post_title=Systems --post_name=systems --porcelain)
  $CLI post create --post_type=page --post_status=publish --post_title='Pentarch POS' --post_name=pos --post_parent="$P" --post_content='[pentarch_pos_demo_form]

[pentarch_pos_trial_link]' --porcelain >/dev/null
fi
if ! curl -s -m 2 http://127.0.0.1:8080/wp-json/pentarch-pos/v1/public/ping | grep -q '"ok":true'; then
  (cd "$BASE_DIR" && nohup php -S 127.0.0.1:8080 -t "$WP" router-wp.php > wp-server.log 2>&1 &); sleep 1.5
fi
curl -s http://127.0.0.1:8080/wp-json/pentarch-pos/v1/public/ping; echo
