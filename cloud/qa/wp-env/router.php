<?php
// php -S 127.0.0.1:8080 router-wp.php — serves /home/claude/wptest/wp (Pentarch POS Cloud test site)
$root = getenv( 'WP_DIR' ) ?: __DIR__ . '/wp';
$p = parse_url( $_SERVER['REQUEST_URI'], PHP_URL_PATH );
if ( $p !== '/' && is_file( $root . $p ) && substr( $p, -4 ) !== '.php' ) { return false; }
if ( substr( $p, -4 ) === '.php' && is_file( $root . $p ) ) { $_SERVER['SCRIPT_NAME'] = $p; $_SERVER['SCRIPT_FILENAME'] = $root . $p; chdir( dirname( $root . $p ) ); require $root . $p; return; }
if ( is_dir( $root . $p ) && is_file( $root . rtrim( $p, '/' ) . '/index.php' ) ) { $f = $root . rtrim( $p, '/' ) . '/index.php'; $_SERVER['SCRIPT_NAME'] = rtrim( $p, '/' ) . '/index.php'; chdir( dirname( $f ) ); require $f; return; }
$_SERVER['SCRIPT_NAME'] = '/index.php'; chdir( $root ); require $root . '/index.php';
