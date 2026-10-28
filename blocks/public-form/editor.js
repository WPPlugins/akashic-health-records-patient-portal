/**
 * Editor script for the akashere/public-form block. Hand-written against the WordPress `wp.*` UMD
 * globals (no build step) — enqueued directly by AKASHERE_Public_Form_Block on
 * `enqueue_block_editor_assets`. The block is DYNAMIC: `save` returns null and the front end is
 * rendered by the PHP render_callback (which reuses the shortcode's enqueue), so the selected form
 * handle lives in the block-delimiter JSON and is immune to WP's smart-quote texturization.
 *
 * `window.akasherePublicFormBlock.forms` is localized server-side: an array of { handle, label }
 * for the org's published public forms (label = the form's stored title, falling back to the handle).
 */
( function ( wp ) {
	if ( ! wp || ! wp.blocks || ! wp.element ) {
		return;
	}

	var registerBlockType = wp.blocks.registerBlockType;
	var el = wp.element.createElement;
	var Fragment = wp.element.Fragment;
	var useBlockProps = wp.blockEditor.useBlockProps;
	var InspectorControls = wp.blockEditor.InspectorControls;
	var SelectControl = wp.components.SelectControl;
	var PanelBody = wp.components.PanelBody;
	var Placeholder = wp.components.Placeholder;
	var __ = wp.i18n.__;
	var TEXT_DOMAIN = 'akashic-health-records-patient-portal';

	var data = window.akasherePublicFormBlock || { forms: [] };
	var forms = Array.isArray( data.forms ) ? data.forms : [];

	var options = [ { label: __( 'Select a form…', TEXT_DOMAIN ), value: '' } ].concat(
		forms.map( function ( form ) {
			return { label: form.label || form.handle, value: form.handle };
		} )
	);

	registerBlockType( 'akashere/public-form', {
		apiVersion: 3,
		title: __( 'Public Form', TEXT_DOMAIN ),
		description: __( 'Embed a published Akashic public intake form.', TEXT_DOMAIN ),
		category: 'embed',
		icon: 'feedback',
		keywords: [ __( 'form', TEXT_DOMAIN ), __( 'intake', TEXT_DOMAIN ), 'akashic' ],
		supports: { html: false, customClassName: true },
		attributes: { handle: { type: 'string', default: '' } },

		edit: function ( props ) {
			var handle = props.attributes.handle || '';
			var blockProps = useBlockProps();
			var selected = forms.filter( function ( form ) {
				return form.handle === handle;
			} )[ 0 ];

			var picker = el( SelectControl, {
				label: __( 'Public form', TEXT_DOMAIN ),
				value: handle,
				options: options,
				onChange: function ( value ) {
					props.setAttributes( { handle: value } );
				},
			} );

			return el(
				Fragment,
				null,
				el(
					InspectorControls,
					null,
					el( PanelBody, { title: __( 'Form', TEXT_DOMAIN ), initialOpen: true }, picker )
				),
				el(
					'div',
					blockProps,
					el(
						Placeholder,
						{
							icon: 'feedback',
							label: __( 'Public Form', TEXT_DOMAIN ),
							instructions: handle
								? undefined
								: __( 'Choose a published form to embed on this page.', TEXT_DOMAIN ),
						},
						handle
							? el(
									'p',
									null,
									__( 'Embedding: ', TEXT_DOMAIN ) +
										( selected ? selected.label || selected.handle : handle )
							  )
							: picker
					)
				)
			);
		},

		// Dynamic block — the front end is rendered by the PHP render_callback.
		save: function () {
			return null;
		},
	} );
} )( window.wp );
