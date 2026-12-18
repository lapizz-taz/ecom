<?php
/**
 * Offline simulation of FFC_Advance with the real FFC_Checkout and FFC_Settings:
 * Fullfilio's answer (stubbed FFC_Api) → delivery level → the store's rule for
 * that level → the advance, the "pay on delivery" rest, and what the checkout
 * refuses. No WordPress, no network.
 * Run: php integrations/woocommerce/test/advance-sim.php
 */

define( 'ABSPATH', __DIR__ . '/' );
define( 'FFC_VERSION', '1.5.1' );
define( 'FFC_URL', 'https://shop.test/wp-content/plugins/fullfilio-connect/' );
define( 'MINUTE_IN_SECONDS', 60 );
define( 'HOUR_IN_SECONDS', 3600 );

$GLOBALS['OPTIONS']    = array();
$GLOBALS['TRANSIENTS'] = array();
$GLOBALS['CALLS']      = array();
$GLOBALS['ANSWER']     = array( 'ok' => true, 'body' => array( 'decision' => 'allow', 'reason' => 'ALLOW' ) );

function __( $s ) { return $s; }
function add_action() {}
function add_filter() {}
function get_option( $k, $d = false ) { return array_key_exists( $k, $GLOBALS['OPTIONS'] ) ? $GLOBALS['OPTIONS'][ $k ] : $d; }
function update_option( $k, $v, $a = true ) { $GLOBALS['OPTIONS'][ $k ] = $v; return true; }
function get_transient( $k ) { return isset( $GLOBALS['TRANSIENTS'][ $k ] ) ? $GLOBALS['TRANSIENTS'][ $k ] : false; }
function set_transient( $k, $v, $t ) { $GLOBALS['TRANSIENTS'][ $k ] = $v; $GLOBALS['TTL'][ $k ] = $t; return true; }
function wp_strip_all_tags( $s ) { return strip_tags( (string) $s ); }
function wp_json_encode( $d ) { return json_encode( $d ); }
function wc_format_decimal( $n, $dp = 2 ) { return number_format( (float) $n, $dp, '.', '' ); }
function get_woocommerce_currency_symbol() { return '&#2547;'; }
function wc_get_price_decimals() { return 0; }
function esc_url_raw( $u ) { return $u; }
function sanitize_text_field( $s ) { return trim( (string) $s ); }
class WP_Error {}
class FFC_Log { public static function warning( $m, $c = array() ) {} public static function info( $m, $c = array() ) {} }
class FFC_Api {
	public static function send( $type, $payload, $event_id = null, $timeout = 15 ) {
		$GLOBALS['CALLS'][] = array( $type, $payload );
		$a = $GLOBALS['ANSWER'];
		return array( 'ok' => $a['ok'], 'status' => $a['ok'] ? 200 : 0, 'retry' => ! $a['ok'], 'error' => $a['ok'] ? '' : 'timeout', 'body' => $a['ok'] ? $a['body'] : array() );
	}
}
class SimSession {
	public $data = array();
	public function get( $k, $d = null ) { return array_key_exists( $k, $this->data ) ? $this->data[ $k ] : $d; }
	public function set( $k, $v ) { $this->data[ $k ] = $v; }
}
class SimWC { public $session; public $cart = null; public function __construct() { $this->session = new SimSession(); } }
$GLOBALS['WC'] = new SimWC();
function WC() { return $GLOBALS['WC']; }
// 1.7.0: the order is being placed while one of these hooks runs; counters live in the database.
$GLOBALS['DOING'] = '';
function doing_action( $h ) { return $GLOBALS['DOING'] === $h; }
function wp_unslash( $v ) { return $v; }
function apply_filters( $n, $v ) { return $v; }
function wp_rand( $a, $b ) { return 1; }
class SimDB {
	public $options = 'wp_options';
	public $rows    = array();
	public function prepare( $sql, ...$a ) { foreach ( $a as $x ) { $sql = preg_replace( '/%s/', "'" . $x . "'", $sql, 1 ); } return $sql; }
	public function query( $sql ) { if ( preg_match( "/VALUES \('([^']+)'/", $sql, $m ) ) { $this->rows[ $m[1] ] = ( $this->rows[ $m[1] ] ?? 0 ) + 1; } return 1; }
	public function get_var( $sql ) { return preg_match( "/option_name = '([^']+)'/", $sql, $m ) ? ( $this->rows[ $m[1] ] ?? null ) : null; }
	public function get_col( $sql ) { return array(); }
}
$GLOBALS['wpdb'] = new SimDB();
$_SERVER['REMOTE_ADDR'] = '203.0.113.9';
require __DIR__ . '/../fullfilio-connect/includes/class-ffc-net.php';

require __DIR__ . '/../fullfilio-connect/includes/class-ffc-settings.php';
require __DIR__ . '/../fullfilio-connect/includes/class-ffc-checkout.php';
require __DIR__ . '/../fullfilio-connect/includes/class-ffc-advance.php';

$ok = 0; $fail = 0;
function check( $label, $cond ) {
	global $ok, $fail;
	if ( $cond ) { $ok++; echo "  ok   $label\n"; } else { $fail++; echo "  FAIL $label\n"; }
}
function answer( $body, $ok = true ) {
	$GLOBALS['ANSWER'] = array( 'ok' => $ok, 'body' => $body );
	$GLOBALS['TRANSIENTS'] = array();
}

// A connected store with the order shield on and the advance on.
update_option( FFC_Settings::CONNECTION, array( 'endpoint' => 'https://fn.test', 'channel_id' => '00000000-0000-4000-8000-000000000001', 'secret' => str_repeat( 'k', 40 ) ) );
update_option( FFC_Settings::CONFIG, array( 'shield' => true, 'shield_fail_open' => true ) );
FFC_Advance::save( array(
	'enabled' => '1', 'hide_cod' => '1',
	'rule_GOOD' => 'cod', 'rule_MID' => 'delivery', 'rule_LOW' => 'percent_order', 'value_LOW' => '25',
	'rule_NEW' => 'fixed', 'value_NEW' => '150', 'rule_ERROR' => 'percent_delivery', 'value_ERROR' => '50',
	'gateways' => array( 'bkash', 'cod', 'sslcommerz' ),
) );

echo "Rules\n";
check( 'on with the shield', FFC_Advance::on() );
$s = FFC_Advance::settings();
check( 'cash on delivery never takes an advance', ! in_array( 'cod', $s['gateways'], true ) );
check( 'delivery rule ignores a value', 0.0 === (float) $s['rules']['MID']['value'] );
check( 'rule amounts', 120.0 === FFC_Advance::rule_amount( 'delivery', 0, 1370, 120 ) && 342.5 === FFC_Advance::rule_amount( 'percent_order', 25, 1370, 120 )
	&& 60.0 === FFC_Advance::rule_amount( 'percent_delivery', 50, 1370, 120 ) && 150.0 === FFC_Advance::rule_amount( 'fixed', 150, 1370, 120 ) && 0.0 === FFC_Advance::rule_amount( 'cod', 0, 1370, 120 ) );
$p = FFC_Advance::plan( array( 'decision' => 'allow', 'level' => 'GOOD' ), 1370, 120 );
check( 'GOOD: cash on delivery', 0.0 === (float) $p['advance'] && 0.0 === (float) $p['due'] );
$p = FFC_Advance::plan( array( 'decision' => 'allow', 'level' => 'MID' ), 1370, 120 );
check( 'MID: the delivery charge now, the rest on delivery', 120.0 === (float) $p['advance'] && 1250.0 === (float) $p['due'] );
$p = FFC_Advance::plan( array( 'decision' => 'allow', 'level' => 'LOW' ), 1370, 120 );
check( 'LOW: 25% rounded up to a whole amount', 343.0 === (float) $p['advance'] && 1027.0 === (float) $p['due'] );
$p = FFC_Advance::plan( array( 'decision' => 'allow', 'level' => 'NEW' ), 100, 0 );
check( 'never more than the order (then paid in full, nothing on delivery)', 100.0 === (float) $p['advance'] && 0.0 === (float) $p['due'] );
$p = FFC_Advance::plan( array( 'decision' => 'advance', 'level' => 'GOOD', 'advance_amount' => 200 ), 1370, 120 );
check( 'Fullfilio\'s own advance applies even for a GOOD level', 200.0 === (float) $p['advance'] );
$p = FFC_Advance::plan( array( 'decision' => 'advance', 'level' => 'LOW', 'advance_amount' => 200 ), 1370, 120 );
check( 'the larger of the two applies', 343.0 === (float) $p['advance'] );
$p = FFC_Advance::plan( array( 'decision' => 'allow', 'level' => '' ), 1370, 120 );
check( 'no level (shield off or paused): no advance', 0.0 === (float) $p['advance'] );
check( 'only the chosen online methods take it', FFC_Advance::is_advance_gateway( 'bkash' ) && ! FFC_Advance::is_advance_gateway( 'nagad' ) && ! FFC_Advance::is_advance_gateway( 'cod' ) && ! FFC_Advance::is_advance_gateway( '' ) );

echo "Fullfilio's answer\n";
answer( array( 'decision' => 'allow', 'reason' => 'ALLOW', 'level' => array( 'tier' => 'MID', 'rate' => 64, 'parcels' => 11 ), 'levels' => array( 'good_min' => 85, 'mid_min' => 55, 'min_parcels' => 2 ) ) );
$d = FFC_Checkout::decision( '01712-345678', 1370, 'bkash', 'Mirpur' );
check( 'level read from the answer', 'MID' === $d['level'] && 'allow' === $d['decision'] );
check( 'the store\'s thresholds are kept for the plugin page', 85.0 === (float) FFC_Advance::levels()['good_min'] );
FFC_Checkout::decision( '01712345678', 1370, 'cod', 'Mirpur' );
check( 'one lookup per phone and order value, whatever the payment method', 1 === count( $GLOBALS['CALLS'] ) );
answer( array( 'decision' => 'allow', 'reason' => 'CHECK_PENDING' ) );
check( 'a check still running counts as "couldn\'t check"', 'ERROR' === FFC_Checkout::decision( '01712345679', 1370, '', '' )['level'] );
answer( array(), false );
check( 'Fullfilio unreachable (fail open): "couldn\'t check"', 'ERROR' === FFC_Checkout::decision( '01712345670', 1370, '', '' )['level'] );
answer( array( 'decision' => 'allow', 'reason' => 'OFF' ) );
check( 'shield off in Fullfilio: no level', '' === FFC_Checkout::decision( '01712345671', 1370, '', '' )['level'] );
answer( array( 'decision' => 'advance', 'reason' => 'ADVANCE', 'advance_amount' => 120, 'level' => array( 'tier' => 'LOW' ) ) );
$d = FFC_Checkout::decision( '01712345672', 1370, '', '' );
check( 'Fullfilio\'s advance amount is read', 120.0 === $d['advance_amount'] && 'advance' === $d['decision'] );

echo "Placing the order\n";
answer( array( 'decision' => 'allow', 'reason' => 'ALLOW', 'level' => array( 'tier' => 'MID' ) ) );
$e = FFC_Advance::verdict( '01811111111', 'cod', '', 1370, 120, 0, 1370 );
check( 'cash on delivery refused, with the amounts', false !== strpos( $e, "\u{09F3}120" ) && false !== strpos( $e, "\u{09F3}1,250" ) );
check( 'the level is remembered for the checkout', 'MID' === WC()->session->get( FFC_Advance::SESSION )['level'] );
check( 'an offline method is refused too', '' !== FFC_Advance::verdict( '01811111111', 'bacs', '', 1370, 120, 0, 1370 ) );
check( 'an online method paying the whole order is fine', '' === FFC_Advance::verdict( '01811111111', 'bkash', '', 1370, 120, 0, 1370 ) );
check( 'an online method paying the advance (rest as the fee line) is fine', '' === FFC_Advance::verdict( '01811111111', 'bkash', '', 1370, 120, -1250, 120 ) );
check( 'a payment smaller than the advance is refused', false !== strpos( FFC_Advance::verdict( '01811111111', 'bkash', '', 1370, 120, -1300, 70 ), 'now' ) );
check( 'the fee line with cash on delivery is refused', '' !== FFC_Advance::verdict( '01811111111', 'cod', '', 1370, 120, -1250, 120 ) );
answer( array( 'decision' => 'allow', 'reason' => 'ALLOW', 'level' => array( 'tier' => 'GOOD' ) ) );
check( 'a GOOD customer may pay cash on delivery', '' === FFC_Advance::verdict( '01822222222', 'cod', '', 1370, 120, 0, 1370 ) );
answer( array( 'decision' => 'block', 'reason' => 'BLOCK_LIST', 'message' => 'No.' ) );
check( 'a blocked customer is left to the order shield', '' === FFC_Advance::verdict( '01833333333', 'cod', '', 1370, 120, 0, 1370 ) );

echo "Switched off\n";
FFC_Advance::save( array( 'enabled' => '' ) );
check( 'own amounts off: still follows Fullfilio while the shield is on', FFC_Advance::on() && ! FFC_Advance::local_rules() );
check( 'own amounts off: a level Fullfilio allows pays nothing in advance', 0.0 === (float) FFC_Advance::plan( array( 'decision' => 'allow', 'level' => 'MID' ), 1370, 120 )['advance'] );
check( 'own amounts off: Fullfilio\'s advance is still collected', 55.0 === (float) FFC_Advance::plan( array( 'decision' => 'advance', 'level' => 'LOW', 'advance_amount' => 55 ), 1370, 120 )['advance'] );
FFC_Advance::save( array( 'enabled' => '1' ) );
update_option( FFC_Settings::CONFIG, array( 'shield' => false ) );
check( 'on but the order shield is off: nothing applies', ! FFC_Advance::on() );

echo "Order shield (1.5.1)\n";
// The shield alone (advance payment off): Fullfilio's answer decides.
FFC_Advance::save( array( 'enabled' => '' ) );
update_option( FFC_Settings::CONFIG, array( 'shield' => true, 'shield_fail_open' => true ) );
class SimCart { public function get_shipping_total() { return 110; } public function get_shipping_tax() { return 10; } }
WC()->cart = new SimCart();
$GLOBALS['CALLS'] = array();
answer( array( 'decision' => 'advance', 'reason' => 'ADVANCE', 'advance_amount' => 120, 'message' => 'Pay 120 tk in advance.', 'level' => array( 'tier' => 'LOW' ) ) );
$d = FFC_Checkout::decision( '01844444444', 1370, 'cod', 'Mirpur' );
check( 'the cart\'s shipping goes with the check', isset( $GLOBALS['CALLS'][0][1]['shipping'] ) && 120.0 === (float) $GLOBALS['CALLS'][0][1]['shipping'] );
check( 'an advance answer has its amount', 'advance' === $d['decision'] && 120.0 === $d['advance_amount'] );
$ref = new ReflectionMethod( 'FFC_Checkout', 'refuses' );
$ref->setAccessible( true );
check( 'the shield leaves the advance to the advance step (part paid online)', false === $ref->invoke( null, $d, 'cod' ) );
check( 'cash on delivery is refused when Fullfilio asks for an advance', false !== strpos( FFC_Advance::verdict( '01844444444', 'cod', 'Mirpur', 1370, 120, 0, 1370 ), "\u{09F3}120" ) );
check( 'an online payment goes ahead', false === $ref->invoke( null, $d, 'bkash' ) );
FFC_Checkout::decision( '01844444444', 1370, 'bkash', 'Mirpur' );
check( 'asked once per request and order value', 1 === count( $GLOBALS['CALLS'] ) );
// A check still running: the store's "couldn't check" answer, asked again soon (not remembered for 10 minutes).
answer( array( 'decision' => 'advance', 'reason' => 'CHECK_PENDING', 'advance_amount' => 120, 'message' => 'Pay 120 tk in advance.', 'level' => array( 'tier' => 'ERROR' ) ) );
$p = FFC_Checkout::decision( '01855555555', 1370, 'cod', '' );
$key = array_keys( $GLOBALS['TRANSIENTS'] )[0];
check( 'a pending check follows the store\'s policy (here: advance), level "couldn\'t check"', 'advance' === $p['decision'] && 'ERROR' === $p['level'] );
check( 'a pending answer is kept for 30 seconds only', 30 === $GLOBALS['TTL'][ $key ] );
answer( array( 'decision' => 'allow', 'reason' => 'ALLOW', 'level' => array( 'tier' => 'GOOD' ) ) );
FFC_Checkout::decision( '01866666666', 1370, 'cod', '' );
check( 'a real answer is kept for 10 minutes', 600 === $GLOBALS['TTL'][ array_keys( $GLOBALS['TRANSIENTS'] )[0] ] );

echo "Placing the order asks again (1.7.0)\n";
$GLOBALS['TRANSIENTS'] = array();
$GLOBALS['CALLS']      = array();
answer( array( 'decision' => 'allow', 'reason' => 'ALLOW', 'level' => array( 'tier' => 'GOOD' ) ) );
FFC_Checkout::decision( '01877777777', 1370, '', '' ); // while typing: remembered
answer( array( 'decision' => 'block', 'reason' => 'BLOCK_LIST', 'message' => 'Blocked.' ) ); // blocked since
$typing = FFC_Checkout::decision( '01877777777', 1370, '', '' );
check( 'while typing, the remembered answer is used', 'allow' === $typing['decision'] && 1 === count( $GLOBALS['CALLS'] ) );
$r = new ReflectionProperty( 'FFC_Checkout', 'answers' );
$r->setAccessible( true );
$r->setValue( null, array() ); // a new request
$GLOBALS['DOING'] = 'woocommerce_after_checkout_validation';
$placed = FFC_Checkout::decision( '01877777777', 1370, 'cod', 'Mirpur' );
check( 'placing the order asks Fullfilio again and is refused', 'block' === $placed['decision'] && 2 === count( $GLOBALS['CALLS'] ) );
FFC_Checkout::decision( '01877777777', 1370, 'cod', 'Mirpur' );
check( 'the shield and the advance rules in one placement ask once', 2 === count( $GLOBALS['CALLS'] ) );
check( 'the address sent is the visitor\'s', '203.0.113.9' === $GLOBALS['CALLS'][1][1]['ip'] );
$pl = new ReflectionProperty( 'FFC_Checkout', 'placed' );
$pl->setAccessible( true );
check( 'the placed answer is kept for the order', 'block' === $pl->getValue()['decision'] );
$GLOBALS['DOING'] = '';
$ck = new ReflectionMethod( 'FFC_Checkout', 'cache_key' );
$ck->setAccessible( true );
check( 'the remembered answer depends on the delivery charge', $ck->invoke( null, '01877777777', 1370, 60 ) !== $ck->invoke( null, '01877777777', 1370, 120 ) );

echo "\n$ok passed, $fail failed\n";
exit( $fail ? 1 : 0 );
