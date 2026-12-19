<?php
/**
 * Routes Fullfilio calls on this site, all under /wp-json/fullfilio/v1/:
 *
 *   POST pair    {endpoint, channel_id, secret, app_name, app_url, config}
 *   GET  status  health report (versions, queue, checks)
 *   POST unpair  forget the connection (store disconnected in Fullfilio)
 *   POST order-status  {order_id, status, note?, restock?, stock_sync?} set an order's
 *                status as it moved on in Fullfilio, and put returned items back in stock
 *
 * They are authenticated exactly like WooCommerce's own REST API: with the
 * Read/Write API keys the owner approved for Fullfilio (WooCommerce checks
 * them; we only accept users who can manage WooCommerce). Nothing here is
 * reachable without those keys.
 */

defined( 'ABSPATH' ) || exit;

class FFC_Rest {
	const NS = 'fullfilio/v1';

	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );
		// Let WooCommerce authenticate its API keys on our routes too.
		add_filter( 'woocommerce_rest_is_request_to_rest_api', array( __CLASS__, 'is_our_route' ) );
	}

	public static function is_our_route( $is ) {
		if ( $is ) {
			return true;
		}
		// Only the route itself counts: the path right after the REST prefix, or the rest_route parameter. Text
		// anywhere else in the address (another route's query string) must not widen the API keys to other routes.
		$uri    = isset( $_SERVER['REQUEST_URI'] ) ? wp_unslash( $_SERVER['REQUEST_URI'] ) : '';
		$path   = (string) wp_parse_url( $uri, PHP_URL_PATH );
		$marker = '/' . trim( rest_get_url_prefix(), '/' ) . '/';
		$at     = strpos( $path, $marker );
		if ( false !== $at && 0 === strpos( substr( $path, $at + strlen( $marker ) ), self::NS . '/' ) ) {
			return true;
		}
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- routing only, nothing is changed here.
		$route = isset( $_GET['rest_route'] ) && is_string( $_GET['rest_route'] ) ? wp_unslash( $_GET['rest_route'] ) : '';
		return 0 === strpos( '/' . ltrim( $route, '/' ), '/' . self::NS . '/' );
	}

	public static function routes() {
		$admin = array( __CLASS__, 'can_manage' );
		register_rest_route( self::NS, '/pair', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'pair' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/status', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'status' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/unpair', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'unpair' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/order-status', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'order_status' ), 'permission_callback' => $admin ) );
	}

	public static function can_manage() {
		if ( current_user_can( 'manage_woocommerce' ) ) {
			return true;
		}
		return new WP_Error( 'ffc_forbidden', __( 'Use the WooCommerce API keys approved for Fullfilio.', 'fullfilio-connect' ), array( 'status' => rest_authorization_required_code() ) );
	}

	public static function pair( WP_REST_Request $request ) {
		$saved = FFC_Settings::save_connection( (array) $request->get_json_params() );
		if ( is_wp_error( $saved ) ) {
			$saved->add_data( array( 'status' => 422 ) );
			return $saved;
		}
		FFC_Log::info( 'Connected to Fullfilio', array( 'channel' => FFC_Settings::connection()['channel_id'] ) );
		FFC_Health::schedule();
		// Say hello in the background so Fullfilio shows the plugin as online straight away.
		FFC_Outbox::push( 'heartbeat', FFC_Health::report() );
		return rest_ensure_response( array( 'ok' => true, 'version' => FFC_VERSION, 'report' => FFC_Health::report() ) );
	}

	public static function status() {
		return rest_ensure_response( array( 'ok' => true, 'connected' => FFC_Settings::connected(), 'report' => FFC_Health::report( true ) ) );
	}

	public static function order_status( WP_REST_Request $request ) {
		$result = FFC_Orders::apply_from_fullfilio( (array) $request->get_json_params() );
		if ( is_wp_error( $result ) ) {
			FFC_Log::warning( 'Order update from Fullfilio not applied: ' . $result->get_error_message() );
			return $result;
		}
		return rest_ensure_response( $result );
	}

	public static function unpair() {
		FFC_Settings::forget_connection();
		FFC_Log::info( 'Disconnected from Fullfilio' );
		return rest_ensure_response( array( 'ok' => true ) );
	}
}
