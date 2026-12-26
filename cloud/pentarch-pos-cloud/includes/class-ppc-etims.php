<?php
/**
 * KRA eTIMS — OSCU proxy for Pentarch POS.
 *
 * The till never holds KRA's communication key (cmcKey). It calls these endpoints with its device token; the plugin
 * adds the tenant's PIN, branch and cmcKey and forwards the request to the KRA eTIMS API (OSCU Specification v2.0).
 *
 *   POST /etims/init    {tin, bhf_id, dvc_srl_no}   → selectInitOsdcInfo; stores the device details + cmcKey
 *   POST /etims/send    {op, body}                  → one of the allowed OSCU operations, returns KRA's JSON as is
 *   GET  /etims/status                              → what is configured (never the key)
 *
 * Environment: SANDBOX (https://etims-api-sbx.kra.go.ke/etims-api/) until Pentarch POS passes KRA's TIS certification.
 * Production needs both a KRA certificate and `define( 'PPC_ETIMS_PRODUCTION', true );` in wp-config.php.
 * Tests can point the sandbox base elsewhere with `define( 'PPC_ETIMS_SANDBOX_URL', 'http://127.0.0.1:8089/etims-api/' );`.
 *
 * @package PentarchPOSCloud
 */

defined( 'ABSPATH' ) || exit;

class PPC_Etims {

	const SANDBOX    = 'https://etims-api-sbx.kra.go.ke/etims-api/';
	const PRODUCTION = 'https://etims-api.kra.go.ke/etims-api/';
	const OPS        = array( 'selectCodeList', 'selectItemClsList', 'saveItem', 'insertStockIO', 'saveStockMaster', 'saveTrnsSalesOsdc', 'selectNoticeList', 'selectTrnsPurchaseSalesList', 'insertTrnsPurchase', 'selectImportItemList', 'updateImportItem' );

	public static function env() {
		return ( defined( 'PPC_ETIMS_PRODUCTION' ) && PPC_ETIMS_PRODUCTION ) ? 'production' : 'sandbox';
	}

	public static function base() {
		if ( 'production' === self::env() ) {
			return self::PRODUCTION;
		}
		return defined( 'PPC_ETIMS_SANDBOX_URL' ) ? PPC_ETIMS_SANDBOX_URL : self::SANDBOX;
	}

	private static function key( $tenant ) {
		return 'ppc_etims_' . (int) $tenant->id;
	}

	public static function config( $tenant ) {
		$c = get_option( self::key( $tenant ) );
		return is_array( $c ) ? $c : null;
	}

	/** Encrypt the communication key at rest with a key derived from the site's salts (AES-256-CBC when OpenSSL exists). */
	private static function seal( $plain ) {
		if ( ! function_exists( 'openssl_encrypt' ) ) {
			return 'plain:' . $plain;
		}
		$k  = hash( 'sha256', wp_salt( 'auth' ) . '|ppc-etims', true );
		$iv = random_bytes( 16 );
		return 'aes:' . base64_encode( $iv . openssl_encrypt( $plain, 'aes-256-cbc', $k, OPENSSL_RAW_DATA, $iv ) );
	}

	private static function unseal( $sealed ) {
		if ( 0 === strpos( (string) $sealed, 'plain:' ) ) {
			return substr( $sealed, 6 );
		}
		if ( 0 !== strpos( (string) $sealed, 'aes:' ) || ! function_exists( 'openssl_decrypt' ) ) {
			return '';
		}
		$raw = base64_decode( substr( $sealed, 4 ) );
		$k   = hash( 'sha256', wp_salt( 'auth' ) . '|ppc-etims', true );
		return (string) openssl_decrypt( substr( $raw, 16 ), 'aes-256-cbc', $k, OPENSSL_RAW_DATA, substr( $raw, 0, 16 ) );
	}

	/** POST one request to KRA. Returns decoded JSON or WP_Error. */
	private static function post( $op, $body, $headers = array() ) {
		$res = wp_remote_post(
			self::base() . $op,
			array(
				'timeout' => 25,
				'headers' => array_merge( array( 'Content-Type' => 'application/json' ), $headers ),
				'body'    => wp_json_encode( $body ),
			)
		);
		if ( is_wp_error( $res ) ) {
			return PPC_Util::err( 'etims_unreachable', 'KRA eTIMS did not answer: ' . $res->get_error_message(), 502 );
		}
		$code = (int) wp_remote_retrieve_response_code( $res );
		$json = json_decode( wp_remote_retrieve_body( $res ), true );
		if ( $code >= 500 || ! is_array( $json ) ) {
			return PPC_Util::err( 'etims_unreachable', 'KRA eTIMS answered HTTP ' . $code, 502 );
		}
		return $json;
	}

	public static function init( $tenant, $p ) {
		$tin = strtoupper( sanitize_text_field( isset( $p['tin'] ) ? $p['tin'] : '' ) );
		$bhf = sanitize_text_field( isset( $p['bhf_id'] ) ? $p['bhf_id'] : '00' );
		$dvc = sanitize_text_field( isset( $p['dvc_srl_no'] ) ? $p['dvc_srl_no'] : '' );
		if ( ! preg_match( '/^[AP]\d{9}[A-Z]$/', $tin ) || ! preg_match( '/^\d{2}$/', $bhf ) || '' === $dvc ) {
			return PPC_Util::err( 'etims_bad_input', 'Enter a valid KRA PIN, a 2-digit branch ID and the device serial number.', 422 );
		}
		$r = self::post( 'selectInitOsdcInfo', array( 'tin' => $tin, 'bhfId' => $bhf, 'dvcSrlNo' => $dvc ) );
		if ( is_wp_error( $r ) ) {
			return $r;
		}
		if ( isset( $r['resultCd'] ) && '000' === $r['resultCd'] && ! empty( $r['data']['info']['cmcKey'] ) ) {
			$i = $r['data']['info'];
			update_option(
				self::key( $tenant ),
				array(
					'tin'        => $tin,
					'bhf_id'     => $bhf,
					'dvc_srl_no' => $dvc,
					'cmc_key'    => self::seal( $i['cmcKey'] ),
					'sdc_id'     => isset( $i['sdcId'] ) ? $i['sdcId'] : '',
					'mrc_no'     => isset( $i['mrcNo'] ) ? $i['mrcNo'] : '',
					'taxpayer'   => isset( $i['taxprNm'] ) ? $i['taxprNm'] : '',
					'env'        => self::env(),
					'at'         => time(),
				),
				false
			);
			unset( $r['data']['info']['cmcKey'] ); // the key stays on the server
		}
		$r['env'] = self::env();
		return $r;
	}

	public static function send( $tenant, $p ) {
		$op = isset( $p['op'] ) ? (string) $p['op'] : '';
		if ( ! in_array( $op, self::OPS, true ) ) {
			return PPC_Util::err( 'etims_bad_op', 'This eTIMS operation is not allowed.', 400 );
		}
		$c = self::config( $tenant );
		if ( ! $c || empty( $c['cmc_key'] ) ) {
			return PPC_Util::err( 'etims_not_initialised', 'Initialise the eTIMS device first (Settings → KRA eTIMS).', 409 );
		}
		$cmc  = self::unseal( $c['cmc_key'] );
		$body = isset( $p['body'] ) && is_array( $p['body'] ) ? $p['body'] : array();
		// PIN, branch and key always come from the server record, never from the device
		$body['tin']    = $c['tin'];
		$body['bhfId']  = $c['bhf_id'];
		$body['cmcKey'] = $cmc;
		return self::post(
			$op,
			$body,
			array(
				'tin'    => $c['tin'],
				'bhfId'  => $c['bhf_id'],
				'cmcKey' => $cmc,
			)
		);
	}

	public static function status( $tenant ) {
		$c = self::config( $tenant );
		if ( ! $c ) {
			return array( 'configured' => false, 'env' => self::env() );
		}
		return array(
			'configured' => true,
			'env'        => isset( $c['env'] ) ? $c['env'] : self::env(),
			'tin'        => $c['tin'],
			'bhf_id'     => $c['bhf_id'],
			'sdc_id'     => $c['sdc_id'],
			'mrc_no'     => $c['mrc_no'],
			'taxpayer'   => $c['taxpayer'],
		);
	}
}
