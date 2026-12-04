const mockVegaEmbed = jest.fn();

jest.mock( 'vega-embed', () => ( ...args ) => mockVegaEmbed( ...args ), { virtual: true } );

const registeredWindowListeners = [];
const originalWindowAddEventListener = window.addEventListener.bind( window );

const registeredDocumentListeners = [];
const originalDocumentAddEventListener = document.addEventListener.bind( document );

const flushMicrotasks = async () => {
	await Promise.resolve();
	await Promise.resolve();
};

describe( 'visualization block frontend view', () => {
	beforeEach( () => {
		jest.resetModules();
		jest.clearAllMocks();

		jest.spyOn( window, 'addEventListener' ).mockImplementation( ( type, handler, options ) => {
			registeredWindowListeners.push( { type, handler, options } );
			return originalWindowAddEventListener( type, handler, options );
		} );

		jest.spyOn( document, 'addEventListener' ).mockImplementation( ( type, handler, options ) => {
			registeredDocumentListeners.push( { type, handler, options } );
			return originalDocumentAddEventListener( type, handler, options );
		} );

		document.body.innerHTML = '';
		delete window.vegaLitePlugin;
	} );

	afterEach( () => {
		while ( registeredWindowListeners.length > 0 ) {
			const { type, handler, options } = registeredWindowListeners.pop();
			window.removeEventListener( type, handler, options );
		}
		while ( registeredDocumentListeners.length > 0 ) {
			const { type, handler, options } = registeredDocumentListeners.pop();
			document.removeEventListener( type, handler, options );
		}
		jest.restoreAllMocks();
		jest.useRealTimers();
	} );

	it( 'renders all charts even when blocks share duplicate config and datavis IDs', async () => {
		const specOne = { title: 'Chart One', mark: 'bar' };
		const specTwo = { title: 'Chart Two', mark: 'line' };

		document.body.innerHTML = `
			<div class="visualization-block" data-datavis="dup-datavis" data-config="dup-config">
				<script id="dup-config" type="application/json">${ JSON.stringify( specOne ) }</script>
				<div id="dup-datavis"></div>
			</div>
			<div class="visualization-block" data-datavis="dup-datavis" data-config="dup-config">
				<script id="dup-config" type="application/json">${ JSON.stringify( specTwo ) }</script>
				<div id="dup-datavis"></div>
			</div>
		`;

		mockVegaEmbed.mockImplementation( ( node ) => {
			node.classList.add( 'vega-embed' );
			return Promise.resolve( {
				view: { addEventListener: jest.fn() },
			} );
		} );

		const readyEvents = [];
		document.addEventListener( 'vegalite:ready', ( event ) => {
			readyEvents.push( { target: event.target, detail: event.detail } );
		} );

		require( './view' );
		window.dispatchEvent( new window.Event( 'load' ) );
		await flushMicrotasks();

		const blocks = document.querySelectorAll( '.visualization-block' );
		const firstVisNode = blocks[ 0 ].querySelector( '#dup-datavis' );
		const secondVisNode = blocks[ 1 ].querySelector( '#dup-datavis' );

		expect( mockVegaEmbed ).toHaveBeenCalledTimes( 2 );
		expect( mockVegaEmbed ).toHaveBeenNthCalledWith(
			1,
			firstVisNode,
			specOne,
			{ actions: false }
		);
		expect( mockVegaEmbed ).toHaveBeenNthCalledWith(
			2,
			secondVisNode,
			specTwo,
			{ actions: false }
		);

		expect( window.vegaLitePlugin.visualizations.size ).toBe( 2 );
		expect( window.vegaLitePlugin.visualizations.get( firstVisNode ) ).toMatchObject( {
			id: 'dup-datavis',
			spec: specOne,
		} );
		expect( window.vegaLitePlugin.visualizations.get( secondVisNode ) ).toMatchObject( {
			id: 'dup-datavis',
			spec: specTwo,
		} );

		expect( readyEvents ).toHaveLength( 2 );
		expect( readyEvents[ 0 ].target ).toBe( blocks[ 0 ] );
		expect( readyEvents[ 1 ].target ).toBe( blocks[ 1 ] );
	} );

	it( 'renders multiple charts with unique IDs and forwards click events to each block', async () => {
		const specOne = { title: 'Unique One', mark: 'point' };
		const specTwo = { title: 'Unique Two', mark: 'arc' };

		document.body.innerHTML = `
			<div class="visualization-block" data-datavis="_abc-1-datavis" data-config="_abc-1-config">
				<script id="_abc-1-config" type="application/json">${ JSON.stringify( specOne ) }</script>
				<div id="_abc-1-datavis"></div>
			</div>
			<div class="visualization-block" data-datavis="_abc-2-datavis" data-config="_abc-2-config">
				<script id="_abc-2-config" type="application/json">${ JSON.stringify( specTwo ) }</script>
				<div id="_abc-2-datavis"></div>
			</div>
		`;

		const clickHandlers = [];
		mockVegaEmbed.mockImplementation( ( node ) => {
			node.classList.add( 'vega-embed' );
			const addEventListener = jest.fn( ( _event, callback ) => {
				clickHandlers.push( callback );
			} );
			return Promise.resolve( { view: { addEventListener } } );
		} );

		const clickEvents = [];
		document.addEventListener( 'vegalite:click', ( event ) => {
			clickEvents.push( event.detail );
		} );

		require( './view' );
		window.dispatchEvent( new window.Event( 'load' ) );
		await flushMicrotasks();

		expect( mockVegaEmbed ).toHaveBeenCalledTimes( 2 );
		expect( window.vegaLitePlugin.visualizations.size ).toBe( 2 );

		clickHandlers[ 1 ]( null, { datum: { category: 'B' } } );
		expect( clickEvents ).toEqual( [
			{
				id: '_abc-2-datavis',
				datum: { category: 'B' },
			},
		] );
	} );

	it( 'skips already-embedded charts on resize and embeds newly visible responsive variants', async () => {
		jest.useFakeTimers();

		document.body.innerHTML = `
			<div class="visualization-block" data-datavis="mobile-datavis" data-config="mobile-config">
				<script id="mobile-config" type="application/json">{ "mark": "bar" }</script>
				<div id="mobile-datavis"></div>
			</div>
			<div class="visualization-block" data-datavis="desktop-datavis" data-config="desktop-config" data-min-width="800">
				<script id="desktop-config" type="application/json">{ "mark": "line" }</script>
				<div id="desktop-datavis"></div>
			</div>
		`;

		let currentWidth = 500;
		const blocks = document.querySelectorAll( '.visualization-block' );
		blocks.forEach( ( block ) => {
			block.getBoundingClientRect = () => ( { width: currentWidth } );
		} );

		mockVegaEmbed.mockImplementation( ( node ) => {
			node.classList.add( 'vega-embed' );
			return Promise.resolve( {
				view: { addEventListener: jest.fn() },
			} );
		} );

		require( './view' );
		window.dispatchEvent( new window.Event( 'load' ) );
		await flushMicrotasks();

		expect( mockVegaEmbed ).toHaveBeenCalledTimes( 1 );
		expect( blocks[ 1 ].classList.contains( 'chart-hidden' ) ).toBe( true );

		currentWidth = 1024;
		window.dispatchEvent( new window.Event( 'resize' ) );
		jest.advanceTimersByTime( 200 );
		await flushMicrotasks();

		expect( mockVegaEmbed ).toHaveBeenCalledTimes( 2 );
		expect( mockVegaEmbed ).toHaveBeenLastCalledWith(
			blocks[ 1 ].querySelector( '#desktop-datavis' ),
			{ mark: 'line' },
			{ actions: false }
		);
		expect( blocks[ 1 ].classList.contains( 'chart-hidden' ) ).toBe( false );
	} );
} );
