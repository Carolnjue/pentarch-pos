<?php
/* Test harness only: write every wp_mail to wp-content/mail.log instead of sending it. */
add_filter( 'pre_wp_mail', function ( $null, $a ) {
	file_put_contents( WP_CONTENT_DIR . '/mail.log', date( 'c' ) . "\nTO: " . ( is_array( $a['to'] ) ? implode( ',', $a['to'] ) : $a['to'] ) . "\nSUBJECT: " . $a['subject'] . "\n" . $a['message'] . "\n-----\n", FILE_APPEND );
	return true;
}, 10, 2 );
