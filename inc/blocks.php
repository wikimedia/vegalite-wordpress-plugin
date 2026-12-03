<?php
/**
 * Register blocks on the PHP side.
 */

namespace Vegalite_Plugin\Blocks;

/**
 * Connect namespace functions to actions & hooks.
 */
function bootstrap() : void {
	add_action( 'init', __NAMESPACE__ . '\\register_blocks' );
}

/**
 * Register our block with the PHP framework.
 */
function register_blocks() : void {
	$blocks_folder = dirname( __DIR__ ) . '/build/blocks';

	register_block_type_from_metadata( $blocks_folder . '/responsive-container' );
	register_block_type_from_metadata(
		$blocks_folder . '/visualization',
		[
			'render_callback' => __NAMESPACE__ . '\\render_visualization_block',
		]
	);
}

/**
 * Find the min-width and max-width values for a block based on its parent
 * responsive container's provided context, if it has one.
 *
 * @param string $chart_id    ID of the chart being rendered.
 * @param array  $breakpoints Dictionary of pixel breakpoint min-widths keyed by chart ID.
 * @return array Array with 'min-width' and 'max-width' properties whenever relevant.
 */
function compute_breakpoint( string $chart_id, array $breakpoints ) : array {
	if ( empty( $breakpoints ) ) {
		return [];
	}

	$min_width = (int) ( $breakpoints[ $chart_id ] ?? 0 );
	$widths = array_values( $breakpoints );
	sort( $widths, SORT_NUMERIC );
	foreach ( $widths as $breakpoint_min_width ) {
		if ( $breakpoint_min_width > $min_width ) {
			$max_width = $breakpoint_min_width - 1;
			if ( $min_width === 0 ) {
				return [
					'max_width' => $max_width,
				];
			}
			return [
				'min_width' => $min_width,
				'max_width' => $max_width,
			];
		}
	}

	return [
		'min_width' => $min_width,
	];
}

/**
 * Render a data-attribute with a specified value, IF that value is present.
 *
 * @param string $attribute_name Name of attribute, e.g. data-max-width.
 * @param any    $value          Value of attribute.
 */
function maybe_render_attribute( string $attribute_name, $value ) : void {
	if ( ! empty( $value ) ) {
		echo sprintf( '%s="%s"', esc_attr( $attribute_name ), esc_attr( $value ) );
	}
}

/**
 * Read the Vega Lite specification out of a block's attributes.
 *
 * Specs are stored base64-encoded so that content filters don't mess up chars
 * like '>' within vega specifications.
 *
 * Blocks saved before 0.7 load the spec as a plain JSON object and remain
 * readable until the post is migrated to the new format with a deprecation.
 *
 * @param array $attributes Block attributes.
 * @return array|null Vega Lite specification, or null if none could be read.
 */
function get_chart_spec( array $attributes ) : ?array {
	if ( ! empty( $attributes['chartSpec'] ) ) {
		$decoded = base64_decode( $attributes['chartSpec'], true );
		if ( $decoded === false ) {
			return null;
		}

		$spec = json_decode( $decoded, true );
		return is_array( $spec ) ? $spec : null;
	}

	return $attributes['json'] ?? null;
}

/**
 * Render function for block.
 *
 * @param array     $attributes Block attributes.
 * @param string    $content    Block content.
 * @param \WP_Block $block      Block instance.
 *
 * @return string
 */
function render_visualization_block( array $attributes, $content, $block ) : string {
	$json     = get_chart_spec( $attributes );
	$chart_id = $attributes['chartId'] ?? '';

	$breakpoints = ! empty( $chart_id )
		? compute_breakpoint( $chart_id, $block->context['vegalite-plugin/breakpoints'] ?? [] )
		: [];

	// Do not continue if we do not have a json string.
	if ( empty( $json ) ) {
		return '';
	}

	// Ensure unique DOM IDs per rendered block even when blocks are duplicated.
	$instance_id = wp_unique_id( ( ! empty( $chart_id ) ? $chart_id : 'chart' ) . '-' );
	$datavis     = sprintf( '%1$s-datavis', $instance_id );
	$config      = sprintf( '%1$s-config', $instance_id );

	// Reserve space for the container, to minimize CLS. Write a max-width and aspect
	// ratio so browser reserve space properly even when chart is capped in width.
	$width  = isset( $json['width'] ) && is_numeric( $json['width'] ) ? (int) $json['width'] : 0;
	$height = isset( $json['height'] ) && is_numeric( $json['height'] ) ? (int) $json['height'] : 0;

	$inline_style = [];
	if ( $width ) {
		$inline_style[] = sprintf( 'max-width:%dpx', $width );
	}
	if ( $width && $height ) {
		$inline_style[] = sprintf( 'aspect-ratio:%d/%d', $width, $height );
	} elseif ( $height ) {
		$inline_style[] = sprintf( 'height:%dpx', $height );
	}
	$inline_style = implode( ';', $inline_style );

	ob_start();
	?>
	<div
		class="visualization-block"
		data-datavis="<?php echo esc_attr( $datavis ); ?>"
		data-config="<?php echo esc_attr( $config ); ?>"
		<?php maybe_render_attribute( 'data-min-width', $breakpoints['min_width'] ?? 0 ); ?>
		<?php maybe_render_attribute( 'data-max-width', $breakpoints['max_width'] ?? 0 ); ?>
	>
		<script id="<?php echo esc_attr( $config ); ?>" type="application/json">
			<?php
			/*
			 * Escape <, >, & and quotes as JSON \u sequences rather than HTML entities:
			 * this prevents a </script> breakout without corrupting expressions such as
			 * "datum.value >= 1000", which the browser does not decode inside a script
			 * element's text content.
			 */
			echo wp_json_encode( $json, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT );
			?>
		</script>
		<div id="<?php echo esc_attr( $datavis ); ?>" <?php maybe_render_attribute( 'style', $inline_style ); ?>></div>
	</div>
	<?php
	return (string) ob_get_clean();
}
