<?php
// Standalone test of PPC_Etims (the OSCU proxy) with minimal WordPress stubs, against the fake KRA sandbox:
//   node app/dev/fake-kra.mjs --port 8089 &   php cloud/qa/etims-php-test.php
define( 'ABSPATH', __DIR__ );
define( 'PPC_ETIMS_SANDBOX_URL', getenv( 'KRA_URL' ) ?: 'http://127.0.0.1:8089/etims-api/' );
class WP_Error { public $c, $m, $d; function __construct( $c, $m, $d = array() ) { $this->c = $c; $this->m = $m; $this->d = $d; } function get_error_message() { return $this->m; } }
function is_wp_error( $x ) { return $x instanceof WP_Error; }
$GLOBALS['opts'] = array();
function get_option( $k ) { return isset( $GLOBALS['opts'][ $k ] ) ? $GLOBALS['opts'][ $k ] : false; }
function update_option( $k, $v, $a = null ) { $GLOBALS['opts'][ $k ] = $v; return true; }
function sanitize_text_field( $s ) { return trim( strip_tags( (string) $s ) ); }
function wp_json_encode( $x ) { return json_encode( $x ); }
function wp_salt( $s ) { return 'test-salt-' . $s; }
$GLOBALS['sent'] = array();
function wp_remote_post( $url, $args ) {
	$GLOBALS['sent'][] = array( 'url' => $url, 'headers' => $args['headers'], 'body' => json_decode( $args['body'], true ) );
	$ch = curl_init( $url );
	$h  = array(); foreach ( $args['headers'] as $k => $v ) { $h[] = "$k: $v"; }
	curl_setopt_array( $ch, array( CURLOPT_POST => true, CURLOPT_POSTFIELDS => $args['body'], CURLOPT_HTTPHEADER => $h, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10 ) );
	$b = curl_exec( $ch ); $code = curl_getinfo( $ch, CURLINFO_HTTP_CODE ); $e = curl_error( $ch );
	if ( false === $b ) { return new WP_Error( 'http', $e ); }
	return array( 'body' => $b, 'code' => $code );
}
function wp_remote_retrieve_body( $r ) { return $r['body']; }
function wp_remote_retrieve_response_code( $r ) { return $r['code']; }
class PPC_Util { static function err( $c, $m, $s = 400 ) { return new WP_Error( $c, $m, array( 'status' => $s ) ); } }
require __DIR__ . '/../pentarch-pos-cloud/includes/class-ppc-etims.php';

$pass = 0; $fail = 0;
function check( $name, $cond, $extra = '' ) { global $pass, $fail; if ( $cond ) { $pass++; echo "✔ $name\n"; } else { $fail++; echo "✘ $name $extra\n"; } }
$t = (object) array( 'id' => 7 );
check( 'environment is sandbox unless PPC_ETIMS_PRODUCTION', 'sandbox' === PPC_Etims::env() );
check( 'send before init is refused', is_wp_error( PPC_Etims::send( $t, array( 'op' => 'saveItem', 'body' => array() ) ) ) );
check( 'bad PIN refused before calling KRA', is_wp_error( PPC_Etims::init( $t, array( 'tin' => 'X1', 'bhf_id' => '00', 'dvc_srl_no' => 'd' ) ) ) && 0 === count( $GLOBALS['sent'] ) );
$r = PPC_Etims::init( $t, array( 'tin' => 'p051234567k', 'bhf_id' => '00', 'dvc_srl_no' => 'PPOS-T1' ) );
check( 'init: KRA answers 000', is_array( $r ) && '000' === $r['resultCd'], json_encode( $r ) );
check( 'init: cmcKey is not returned to the device', ! isset( $r['data']['info']['cmcKey'] ) );
$c = get_option( 'ppc_etims_7' );
check( 'init: cmcKey stored sealed (not plain)', is_array( $c ) && 0 === strpos( $c['cmc_key'], 'aes:' ) && $c['sdc_id'] );
check( 'unknown operation refused', is_wp_error( PPC_Etims::send( $t, array( 'op' => 'deleteEverything', 'body' => array() ) ) ) );
$item = array( 'itemCd' => 'KE2NTU0000001', 'itemClsCd' => '5020230100', 'itemTyCd' => '2', 'itemNm' => 'Brookside Milk 500ml', 'orgnNatCd' => 'KE', 'pkgUnitCd' => 'NT', 'qtyUnitCd' => 'U', 'taxTyCd' => 'A', 'dftPrc' => 65, 'isrcAplcbYn' => 'N', 'useYn' => 'Y', 'regrId' => 'U1', 'regrNm' => 'Mercy', 'modrId' => 'U1', 'modrNm' => 'Mercy', 'tin' => 'A000000000Z', 'cmcKey' => 'forged' );
$r = PPC_Etims::send( $t, array( 'op' => 'saveItem', 'body' => $item ) );
check( 'saveItem forwarded and accepted', is_array( $r ) && '000' === $r['resultCd'], json_encode( $r ) );
$last = end( $GLOBALS['sent'] );
check( 'PIN and key come from the server record, not the device', 'P051234567K' === $last['body']['tin'] && 'forged' !== $last['body']['cmcKey'] && $last['headers']['cmcKey'] === $last['body']['cmcKey'] && 'P051234567K' === $last['headers']['tin'] );
check( 'request goes to the sandbox base', 0 === strpos( $last['url'], PPC_ETIMS_SANDBOX_URL ) && str_ends_with( $last['url'], 'saveItem' ) );
// invcNo is unique per run: the fake KRA keeps its state between runs, like the real one
$sale = array( 'trdInvcNo' => 'NRB1-000001', 'invcNo' => 1000000 + ( time() % 900000 ), 'orgInvcNo' => 0, 'salesTyCd' => 'N', 'rcptTyCd' => 'S', 'pmtTyCd' => '01', 'salesSttsCd' => '02', 'cfmDt' => '20261226100509', 'salesDt' => '20261226', 'totItemCnt' => 1, 'taxblAmtA' => 65, 'taxblAmtB' => 0, 'taxblAmtC' => 0, 'taxblAmtD' => 0, 'taxblAmtE' => 0, 'taxRtA' => 0, 'taxRtB' => 16, 'taxRtC' => 0, 'taxRtD' => 0, 'taxRtE' => 8, 'taxAmtA' => 0, 'taxAmtB' => 0, 'taxAmtC' => 0, 'taxAmtD' => 0, 'taxAmtE' => 0, 'totTaxblAmt' => 65, 'totTaxAmt' => 0, 'totAmt' => 65, 'prchrAcptcYn' => 'N', 'regrId' => 'U1', 'regrNm' => 'Mercy', 'modrId' => 'U1', 'modrNm' => 'Mercy', 'receipt' => array( 'rcptPbctDt' => '20261226100509', 'prchrAcptcYn' => 'N' ), 'itemList' => array( array( 'itemSeq' => 1, 'itemCd' => 'KE2NTU0000001', 'itemClsCd' => '5020230100', 'itemNm' => 'Brookside Milk 500ml', 'pkgUnitCd' => 'NT', 'pkg' => 1, 'qtyUnitCd' => 'U', 'qty' => 1, 'prc' => 65, 'splyAmt' => 65, 'dcRt' => 0, 'dcAmt' => 0, 'taxTyCd' => 'A', 'taxblAmt' => 65, 'taxAmt' => 0, 'totAmt' => 65 ) ) );
$r = PPC_Etims::send( $t, array( 'op' => 'saveTrnsSalesOsdc', 'body' => $sale ) );
check( 'sale signed through the proxy', is_array( $r ) && '000' === $r['resultCd'] && 16 === strlen( $r['data']['rcptSign'] ), json_encode( $r ) );
$r = PPC_Etims::send( $t, array( 'op' => 'selectTrnsPurchaseSalesList', 'body' => array( 'lastReqDt' => '20200101000000' ) ) );
check( 'supplier invoices fetched through the proxy', is_array( $r ) && in_array( $r['resultCd'], array( '000', '001' ), true ), json_encode( $r ) );
$r = PPC_Etims::send( $t, array( 'op' => 'selectImportItemList', 'body' => array( 'lastReqDt' => '20200101000000' ) ) );
check( 'imports fetched through the proxy', is_array( $r ) && in_array( $r['resultCd'], array( '000', '001' ), true ), json_encode( $r ) );
$s = PPC_Etims::status( $t );
check( 'status never exposes the key', $s['configured'] && ! isset( $s['cmc_key'] ) && ! empty( $s['sdc_id'] ) );
echo "\nPHP eTIMS proxy: $pass passed, $fail failed\n";
exit( $fail ? 1 : 0 );
