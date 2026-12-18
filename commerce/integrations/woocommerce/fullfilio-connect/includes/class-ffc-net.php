<?php
/**
 * The visitor's address and limits that hold when many requests arrive at once.
 *
 * A visitor can write any X-Forwarded-For or CF-Connecting-IP header they like. Those headers
 * are only believed when the request really came through a proxy in front of this site:
 * Cloudflare (by its published ranges), a proxy on this server or the private network, or an
 * address the site lists with the `ffc_trusted_proxies` filter. Otherwise the connecting
 * address (REMOTE_ADDR) is the visitor.
 *
 * @package FullfilioConnect
 */

defined( 'ABSPATH' ) || exit;

class FFC_Net {

	/** Cloudflare's published ranges (cloudflare.com/ips). */
	const CLOUDFLARE = array(
		'173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
		'108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
		'162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
		'2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
		'2a06:98c0::/29', '2c0f:f248::/32',
	);

	/** @var string|null */
	private static $ip = null;

	/** The visitor's address, or '' when none can be read. */
	public static function client_ip() {
		if ( null !== self::$ip ) {
			return self::$ip;
		}
		$remote = self::valid( isset( $_SERVER['REMOTE_ADDR'] ) ? wp_unslash( $_SERVER['REMOTE_ADDR'] ) : '' ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized
		$ip     = $remote;
		if ( '' !== $remote ) {
			if ( self::in_ranges( $remote, self::CLOUDFLARE ) && ! empty( $_SERVER['HTTP_CF_CONNECTING_IP'] ) ) {
				$cf = self::valid( wp_unslash( $_SERVER['HTTP_CF_CONNECTING_IP'] ) ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized
				if ( '' !== $cf ) {
					$ip = $cf;
				}
			} elseif ( self::trusted_proxy( $remote ) ) {
				$ip = self::forwarded( $remote );
			}
		}
		self::$ip = $ip;
		return $ip;
	}

	/**
	 * The rightmost address in X-Forwarded-For that is not a trusted proxy (the one our own
	 * proxies saw), else X-Real-IP, else the proxy itself.
	 */
	private static function forwarded( $remote ) {
		if ( ! empty( $_SERVER['HTTP_X_FORWARDED_FOR'] ) ) {
			$hops = array_reverse( array_map( 'trim', explode( ',', (string) wp_unslash( $_SERVER['HTTP_X_FORWARDED_FOR'] ) ) ) ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized
			foreach ( array_slice( $hops, 0, 10 ) as $hop ) {
				$hop = self::valid( $hop );
				if ( '' === $hop ) {
					break;
				}
				if ( ! self::trusted_proxy( $hop ) ) {
					return $hop;
				}
			}
		}
		if ( ! empty( $_SERVER['HTTP_X_REAL_IP'] ) ) {
			$real = self::valid( wp_unslash( $_SERVER['HTTP_X_REAL_IP'] ) ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized
			if ( '' !== $real ) {
				return $real;
			}
		}
		return $remote;
	}

	/** A proxy of this site: loopback, the private network, or one the site lists. */
	private static function trusted_proxy( $ip ) {
		if ( ! filter_var( $ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE ) ) {
			return true; // private, loopback or reserved: on this server or its network
		}
		$listed = apply_filters( 'ffc_trusted_proxies', array() );
		return is_array( $listed ) && self::in_ranges( $ip, array_map( 'strval', $listed ) );
	}

	/** A valid address, or ''. */
	private static function valid( $value ) {
		$value = trim( (string) $value );
		if ( strlen( $value ) > 45 ) {
			return '';
		}
		$ip = filter_var( $value, FILTER_VALIDATE_IP );
		return false === $ip ? '' : (string) $ip;
	}

	/** True when the address is in one of the ranges ("1.2.3.0/24", "2400:cb00::/32" or a single address). */
	public static function in_ranges( $ip, array $ranges ) {
		$bin = @inet_pton( $ip ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
		if ( false === $bin ) {
			return false;
		}
		foreach ( $ranges as $range ) {
			$parts = explode( '/', $range, 2 );
			$net   = @inet_pton( $parts[0] ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
			if ( false === $net || strlen( $net ) !== strlen( $bin ) ) {
				continue;
			}
			$bits = isset( $parts[1] ) ? (int) $parts[1] : strlen( $bin ) * 8;
			$full = intdiv( $bits, 8 );
			if ( substr( $bin, 0, $full ) !== substr( $net, 0, $full ) ) {
				continue;
			}
			$rest = $bits % 8;
			if ( 0 === $rest ) {
				return true;
			}
			$mask = chr( ( 0xff << ( 8 - $rest ) ) & 0xff );
			if ( ( $bin[ $full ] & $mask ) === ( $net[ $full ] & $mask ) ) {
				return true;
			}
		}
		return false;
	}

	/** The counting key for an address: an IPv6 address by its /64. */
	public static function bucket( $ip ) {
		$bin = '' === $ip ? false : @inet_pton( $ip ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
		if ( false === $bin ) {
			return 'unknown';
		}
		return 16 === strlen( $bin ) ? bin2hex( substr( $bin, 0, 8 ) ) . '/64' : $ip;
	}

	/**
	 * Counts one more and says whether the limit still allows it. Counted in one SQL statement,
	 * so requests arriving together cannot all slip under the limit.
	 *
	 * @param string $name   What is counted (a bucket such as "lead:<ip>").
	 * @param int    $limit  How many per window.
	 * @param int    $window The window in seconds.
	 * @return bool True while the count is within the limit.
	 */
	public static function hit( $name, $limit, $window ) {
		global $wpdb;
		$key = self::key( $name, $window );
		$wpdb->query( // phpcs:ignore WordPress.DB.DirectDatabaseQuery
			$wpdb->prepare(
				"INSERT INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, '1', 'no')
				 ON DUPLICATE KEY UPDATE option_value = option_value + 1",
				$key
			)
		);
		$count = (int) $wpdb->get_var( $wpdb->prepare( "SELECT option_value FROM {$wpdb->options} WHERE option_name = %s", $key ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
		if ( 1 === $count && 0 === wp_rand( 0, 49 ) ) {
			self::sweep();
		}
		return $count <= (int) $limit;
	}

	/** The count so far in the current window, without counting. */
	public static function peek( $name, $window ) {
		global $wpdb;
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT option_value FROM {$wpdb->options} WHERE option_name = %s", self::key( $name, $window ) ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
	}

	private static function key( $name, $window ) {
		$window = max( 60, (int) $window );
		return 'ffc_rl_' . $window . '_' . (int) floor( time() / $window ) . '_' . md5( (string) $name );
	}

	/** Removes counters from windows that have ended (a day back at most per run). */
	private static function sweep() {
		global $wpdb;
		$rows = $wpdb->get_col( "SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE 'ffc\\_rl\\_%' LIMIT 500" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$now  = time();
		$old  = array();
		foreach ( (array) $rows as $name ) {
			if ( preg_match( '/^ffc_rl_(\d+)_(\d+)_/', $name, $m ) && ( (int) $m[2] + 1 ) * (int) $m[1] < $now ) {
				$old[] = $name;
			}
		}
		if ( $old ) {
			$in = implode( ',', array_fill( 0, count( $old ), '%s' ) );
			$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->options} WHERE option_name IN ($in)", $old ) ); // phpcs:ignore WordPress.DB
		}
	}
}
