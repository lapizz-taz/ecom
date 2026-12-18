<?php
/**
 * FFC_Net (plugin 1.7.0): which visitor address is believed, IPv6 buckets, and the counters.
 * Run: php integrations/woocommerce/test/net-sim.php
 */

define( 'ABSPATH', __DIR__ . '/' );
define( 'HOUR_IN_SECONDS', 3600 );

$GLOBALS['ffc_filters'] = array();
function wp_unslash( $v ) { return $v; }
function apply_filters( $name, $value ) { return isset( $GLOBALS['ffc_filters'][ $name ] ) ? $GLOBALS['ffc_filters'][ $name ] : $value; }
function wp_rand( $a, $b ) { return 1; }

/** A stand-in for $wpdb: only the statements FFC_Net sends. */
class Fake_WPDB {
	public $options = 'wp_options';
	public $rows    = array();
	public function prepare( $sql, ...$args ) {
		$args = is_array( $args[0] ?? null ) ? $args[0] : $args;
		foreach ( $args as $a ) {
			$sql = preg_replace( '/%s/', "'" . addslashes( $a ) . "'", $sql, 1 );
		}
		return $sql;
	}
	public function query( $sql ) {
		if ( preg_match( "/VALUES \('([^']+)', '1', 'no'\)/", $sql, $m ) ) {
			$this->rows[ $m[1] ] = isset( $this->rows[ $m[1] ] ) ? $this->rows[ $m[1] ] + 1 : 1;
		}
		return 1;
	}
	public function get_var( $sql ) {
		return preg_match( "/option_name = '([^']+)'/", $sql, $m ) && isset( $this->rows[ $m[1] ] ) ? $this->rows[ $m[1] ] : null;
	}
	public function get_col( $sql ) { return array_keys( $this->rows ); }
}
$GLOBALS['wpdb'] = new Fake_WPDB();

require __DIR__ . '/../fullfilio-connect/includes/class-ffc-net.php';

$ok = 0; $fail = 0;
function check( $label, $cond ) {
	global $ok, $fail;
	if ( $cond ) { $ok++; echo "  PASS  $label\n"; } else { $fail++; echo "  FAIL  $label\n"; }
}
/** The address FFC_Net believes for these request headers. */
function ip_for( array $server, array $trusted = array() ) {
	$_SERVER = $server;
	$GLOBALS['ffc_filters']['ffc_trusted_proxies'] = $trusted;
	$r = new ReflectionProperty( 'FFC_Net', 'ip' );
	$r->setAccessible( true );
	$r->setValue( null, null );
	return FFC_Net::client_ip();
}

echo "Visitor address\n";
check( 'direct visit: the connecting address', '203.0.113.9' === ip_for( array( 'REMOTE_ADDR' => '203.0.113.9' ) ) );
check( 'direct visit with forged X-Forwarded-For: ignored', '203.0.113.9' === ip_for( array( 'REMOTE_ADDR' => '203.0.113.9', 'HTTP_X_FORWARDED_FOR' => '1.2.3.4' ) ) );
check( 'direct visit with forged CF-Connecting-IP: ignored', '203.0.113.9' === ip_for( array( 'REMOTE_ADDR' => '203.0.113.9', 'HTTP_CF_CONNECTING_IP' => '1.2.3.4' ) ) );
check( 'direct visit with forged X-Real-IP: ignored', '203.0.113.9' === ip_for( array( 'REMOTE_ADDR' => '203.0.113.9', 'HTTP_X_REAL_IP' => '1.2.3.4' ) ) );
check( 'through Cloudflare (IPv4 range): CF-Connecting-IP', '198.51.100.7' === ip_for( array( 'REMOTE_ADDR' => '172.70.1.2', 'HTTP_CF_CONNECTING_IP' => '198.51.100.7' ) ) );
check( 'through Cloudflare (IPv6 range): CF-Connecting-IP', '2001:db8::5' === ip_for( array( 'REMOTE_ADDR' => '2606:4700:10::1', 'HTTP_CF_CONNECTING_IP' => '2001:db8::5' ) ) );
check( 'Cloudflare with a broken header: the connecting address', '172.70.1.2' === ip_for( array( 'REMOTE_ADDR' => '172.70.1.2', 'HTTP_CF_CONNECTING_IP' => 'not-an-ip' ) ) );
check( 'local proxy: the rightmost address that is not a proxy', '198.51.100.7' === ip_for( array( 'REMOTE_ADDR' => '127.0.0.1', 'HTTP_X_FORWARDED_FOR' => '1.2.3.4, 198.51.100.7, 10.0.0.5' ) ) );
check( 'local proxy, X-Real-IP only', '198.51.100.8' === ip_for( array( 'REMOTE_ADDR' => '10.1.2.3', 'HTTP_X_REAL_IP' => '198.51.100.8' ) ) );
check( 'local proxy, nothing forwarded: the proxy', '10.1.2.3' === ip_for( array( 'REMOTE_ADDR' => '10.1.2.3' ) ) );
check( 'listed proxy (ffc_trusted_proxies) is believed', '198.51.100.9' === ip_for( array( 'REMOTE_ADDR' => '192.0.2.50', 'HTTP_X_FORWARDED_FOR' => '198.51.100.9' ), array( '192.0.2.0/24' ) ) );
check( 'an address not listed is not believed', '192.0.2.50' === ip_for( array( 'REMOTE_ADDR' => '192.0.2.50', 'HTTP_X_FORWARDED_FOR' => '198.51.100.9' ), array( '192.0.3.0/24' ) ) );
check( 'no address at all', '' === ip_for( array() ) );
check( 'a garbage REMOTE_ADDR', '' === ip_for( array( 'REMOTE_ADDR' => 'x; drop' ) ) );

echo "Ranges and buckets\n";
check( '104.16.0.0/13 holds 104.23.255.255', FFC_Net::in_ranges( '104.23.255.255', array( '104.16.0.0/13' ) ) );
check( '104.16.0.0/13 does not hold 104.24.0.0', ! FFC_Net::in_ranges( '104.24.0.0', array( '104.16.0.0/13' ) ) );
check( 'an IPv6 address is not in an IPv4 range', ! FFC_Net::in_ranges( '2606:4700::1', array( '104.16.0.0/13' ) ) );
check( 'IPv4 keeps its address', '203.0.113.9' === FFC_Net::bucket( '203.0.113.9' ) );
check( 'IPv6 addresses in one /64 share a bucket', FFC_Net::bucket( '2001:db8:1:2::1' ) === FFC_Net::bucket( '2001:db8:1:2:ffff::9' ) );
check( 'different /64s do not', FFC_Net::bucket( '2001:db8:1:2::1' ) !== FFC_Net::bucket( '2001:db8:1:3::1' ) );
check( 'no address: one shared bucket', 'unknown' === FFC_Net::bucket( '' ) );

echo "Counters\n";
$allowed = 0;
for ( $i = 0; $i < 12; $i++ ) {
	$allowed += FFC_Net::hit( 'lead:203.0.113.9', 10, HOUR_IN_SECONDS ) ? 1 : 0;
}
check( '10 of 12 allowed with a limit of 10', 10 === $allowed );
check( 'peek reads the count without counting', 12 === FFC_Net::peek( 'lead:203.0.113.9', HOUR_IN_SECONDS ) && 12 === FFC_Net::peek( 'lead:203.0.113.9', HOUR_IN_SECONDS ) );
check( 'another bucket has its own count', FFC_Net::hit( 'lead:198.51.100.7', 10, HOUR_IN_SECONDS ) );
check( 'nothing counted yet reads 0', 0 === FFC_Net::peek( 'never', HOUR_IN_SECONDS ) );

echo "\n$ok passed, $fail failed\n";
exit( $fail ? 1 : 0 );
