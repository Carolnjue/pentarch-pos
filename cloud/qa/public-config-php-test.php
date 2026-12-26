<?php
// Standalone test of PPC_REST::public_config with minimal WordPress stubs: anonymous callers get no Pentarch price
// fields; a valid device (till) or agent token gets them; unknown, revoked or suspended tokens count as anonymous.
//   php cloud/qa/public-config-php-test.php
define( 'ABSPATH', __DIR__ );
define( 'PPC_NS', 'pentarch-pos/v1' );
define( 'MINUTE_IN_SECONDS', 60 );
class WP_Error { public $c; function __construct( $c ) { $this->c = $c; } }
function is_wp_error( $x ) { return $x instanceof WP_Error; }
function sanitize_text_field( $s ) { return trim( (string) $s ); }
function wp_unslash( $s ) { return $s; }
class WP_REST_Request { public $h; function __construct( $h = array() ) { $this->h = $h; } function get_header( $k ) { return isset( $this->h[ $k ] ) ? $this->h[ $k ] : null; } }
class PPC_RateLimit { static function hit() { return true; } }
class PPC_Util { static function ip() { return '127.0.0.1'; } static function err( $c ) { return new WP_Error( $c ); } }
class PPC_Settings {
	static function get( $k ) { return array( 'trial_days' => 30, 'grace_days' => 7, 'whatsapp' => '254729455912', 'software_rate' => 20, 'commission_months' => 12 )[ $k ] ?? ''; }
	static function prices() { return array( 'software_monthly' => 1200, 'software_yearly' => 12000, 'package_complete_till' => 69900, 'currency' => 'KES' ); }
	static function mpesa_configured() { return false; }
}
class PPC_Tenants { static function business_types() { return array( 'duka' => 'Duka' ); } static function auth_token( $t ) { return 'ppd_good' === $t ? array( 'tenant', 'device' ) : null; } }
class PPC_Agents { static function auth_token( $t ) { return 'ppa_good' === $t ? array( (object) array( 'status' => 'active' ) ) : ( 'ppa_susp' === $t ? array( (object) array( 'status' => 'suspended' ) ) : null ); } }
require __DIR__ . '/../pentarch-pos-cloud/includes/class-ppc-rest.php';

$pass = 0; $fail = 0;
function check( $name, $cond, $extra = '' ) { global $pass, $fail; if ( $cond ) { $pass++; echo "✔ $name\n"; } else { $fail++; echo "✘ $name $extra\n"; } }
/** Every key anywhere in the answer that looks like a price (agent commission terms are not Pentarch prices). */
function price_keys( $a, $p = '' ) {
	$out = array();
	foreach ( (array) $a as $k => $v ) {
		if ( 'agent_commission' === $k ) { continue; }
		if ( preg_match( '/price|monthly|yearly|package|setup_only|counter_kit|extra_till|amount/i', (string) $k ) ) { $out[] = $p . $k; }
		if ( is_array( $v ) ) { $out = array_merge( $out, price_keys( $v, $p . $k . '.' ) ); }
	}
	return $out;
}
$anon = PPC_REST::public_config( new WP_REST_Request() );
check( 'anonymous: no price fields at all', array() === price_keys( $anon ), json_encode( price_keys( $anon ) ) );
check( 'anonymous: still gets trial days, contact and business types', 30 === $anon['trial_days'] && '254729455912' === $anon['whatsapp'] && isset( $anon['business_types']['duka'] ) );
foreach ( array( 'Bearer ppd_unknown' => 'unknown till token', 'Bearer ppa_susp' => 'suspended agent', 'Basic abc' => 'non-bearer header', 'Bearer xyz' => 'foreign token' ) as $h => $what ) {
	$r = PPC_REST::public_config( new WP_REST_Request( array( 'authorization' => $h ) ) );
	check( "$what counts as anonymous", ! isset( $r['prices'] ) );
}
$dev = PPC_REST::public_config( new WP_REST_Request( array( 'authorization' => 'Bearer ppd_good' ) ) );
check( 'signed-in till (billing panel) gets the prices', 1200 === $dev['prices']['software_monthly'] );
$alt = PPC_REST::public_config( new WP_REST_Request( array( 'x_ppc_token' => 'ppd_good' ) ) );
check( 'X-PPC-Token fallback works too', isset( $alt['prices'] ) );
$ag = PPC_REST::public_config( new WP_REST_Request( array( 'authorization' => 'Bearer ppa_good' ) ) );
check( 'signed-in agent (portal) gets the prices', 69900 === $ag['prices']['package_complete_till'] );
echo "\nPublic config: $pass passed, $fail failed\n";
exit( $fail ? 1 : 0 );
