<?php
// Test helper for the Pentarch POS Cloud QA scripts (cloud/qa/*.mjs) against the local test site in ./wp.
//   php wpset.php sql "<SQL with {p} for the plugin table prefix>"
//   php wpset.php var "<SELECT …>"            → JSON array of rows
//   php wpset.php settings '{"key":value,…}'  → merged into the plugin settings option
$_SERVER['HTTP_HOST'] = '127.0.0.1:8080';
define( 'WP_USE_THEMES', false );
require ( getenv( 'WP_DIR' ) ?: __DIR__ . '/wp' ) . '/wp-load.php';
global $wpdb;
$cmd = $argv[1] ?? '';
$arg = $argv[2] ?? '';
$q   = str_replace( '{p}', $wpdb->prefix . 'ppc_', $arg );
switch ( $cmd ) {
	case 'sql':
		$r = $wpdb->query( $q );
		if ( false === $r ) { fwrite( STDERR, $wpdb->last_error . "\n" ); exit( 1 ); }
		echo (int) $r;
		break;
	case 'var':
		$rows = $wpdb->get_results( $q, ARRAY_A );
		if ( null === $rows && $wpdb->last_error ) { fwrite( STDERR, $wpdb->last_error . "\n" ); exit( 1 ); }
		echo wp_json_encode( $rows ?: array() );
		break;
	case 'settings':
		$cur = get_option( 'ppc_settings', array() );
		update_option( 'ppc_settings', array_merge( is_array( $cur ) ? $cur : array(), json_decode( $arg, true ) ?: array() ) );
		echo 'ok';
		break;
	default:
		fwrite( STDERR, "usage: php wpset.php sql|var|settings <arg>\n" ); exit( 2 );
}
