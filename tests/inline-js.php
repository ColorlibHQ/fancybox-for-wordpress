<?php
/**
 * Prints the inline script that a plugin directory generates with its default
 * settings, without WordPress.
 *
 *   php tests/inline-js.php [plugin-dir]
 */

define( 'ABSPATH', __DIR__ . '/' );

$plugin_dir = isset( $argv[1] ) ? $argv[1] : dirname( __DIR__ );

// What fancybox.php calls while it loads, plus what the generator needs.
foreach ( array( 'add_action', 'add_filter', 'register_activation_hook', 'register_deactivation_hook', 'is_singular', 'is_admin' ) as $name ) {
	eval( "function $name() { return false; }" ); // phpcs:ignore Squiz.PHP.Eval.Discouraged -- Test stub.
}
function plugin_dir_path( $file ) {
	return dirname( $file ) . '/';
}
function plugin_dir_url() {
	return '/plugin/';
}
function plugin_basename( $file ) {
	return basename( dirname( $file ) ) . '/' . basename( $file );
}
function get_option( $name, $fallback = false ) {
	return $fallback;
}
function apply_filters( $name, $value ) {
	return $value;
}
function wp_parse_args( $args, $defaults ) {
	return array_merge( $defaults, (array) $args );
}
function wp_json_encode( $value ) {
	return json_encode( $value );
}
function esc_js( $text ) {
	return $text;
}
function __( $text ) {
	return $text;
}

require $plugin_dir . '/fancybox.php';

echo mfbfw_build_inline_js( mfbfw_get_settings() ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- JavaScript for a test page.
