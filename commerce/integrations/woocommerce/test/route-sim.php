<?php
/**
 * FFC_Rest::is_our_route (plugin 1.7.1): WooCommerce API keys are accepted only on Fullfilio's own routes.
 * Run: php integrations/woocommerce/test/route-sim.php
 */

define( 'ABSPATH', __DIR__ . '/' );

function wp_unslash( $v ) { return $v; }
function rest_get_url_prefix() { return 'wp-json'; }
function wp_parse_url( $url, $component = -1 ) { return parse_url( $url, $component ); }
function add_action() {}
function add_filter() {}

require __DIR__ . '/../fullfilio-connect/includes/class-ffc-rest.php';

$fail = 0;
function check( $name, $uri, $get, $want ) {
	global $fail;
	$_SERVER['REQUEST_URI'] = $uri;
	$_GET                   = $get;
	$got                    = FFC_Rest::is_our_route( false );
	if ( $got !== $want ) {
		$fail++;
		echo "FAIL $name: got " . var_export( $got, true ) . "\n";
	} else {
		echo "ok   $name\n";
	}
}

check( 'our route', '/wp-json/fullfilio/v1/status', array(), true );
check( 'our route in a subfolder', '/shop/wp-json/fullfilio/v1/pair', array(), true );
check( 'our route by rest_route', '/?rest_route=/fullfilio/v1/status', array( 'rest_route' => '/fullfilio/v1/status' ), true );
check( 'rest_route without leading slash', '/?rest_route=fullfilio/v1/status', array( 'rest_route' => 'fullfilio/v1/status' ), true );
check( 'users route with our path in the query', '/wp-json/wp/v2/users?x=/wp-json/fullfilio/v1/', array( 'x' => '/wp-json/fullfilio/v1/' ), false );
check( 'users route with rest_route text in the query', '/wp-json/wp/v2/users?x=rest_route=/fullfilio/v1/', array( 'x' => 'rest_route=/fullfilio/v1/' ), false );
check( 'users by rest_route', '/?rest_route=/wp/v2/users&y=/fullfilio/v1/', array( 'rest_route' => '/wp/v2/users', 'y' => '/fullfilio/v1/' ), false );
check( 'our name later in another route', '/wp-json/wp/v2/fullfilio/v1/x', array(), false );
check( 'a lookalike namespace', '/wp-json/fullfilio/v10/status', array(), false );
check( 'rest_route as an array', '/?rest_route[]=/fullfilio/v1/status', array( 'rest_route' => array( '/fullfilio/v1/status' ) ), false );
check( 'already a WooCommerce route', '/wp-json/wc/v3/orders', array(), false );

if ( true !== FFC_Rest::is_our_route( true ) ) { $fail++; echo "FAIL keeps true\n"; }

echo $fail ? "\n$fail failed\n" : "\nall passed\n";
exit( $fail ? 1 : 0 );
