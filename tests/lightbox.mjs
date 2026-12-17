#!/usr/bin/env node
/**
 * What links in a post can and cannot make the lightbox do, in real Chrome.
 *
 *   npm test                                  # this checkout
 *   node tests/lightbox.mjs /path/to/plugin   # another version, e.g. the last release
 *
 * Needs PHP and Google Chrome (or CHROME=/path/to/chrome), not WordPress: the page
 * runs the minified files that ship, plus the inline script fancybox.php generates.
 * The test page is served from 127.0.0.1, and the same server under the name
 * "localhost" plays another site. Everything else is blocked.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = dirname( fileURLToPath( import.meta.url ) );
const plugin = resolve( process.argv[ 2 ] || join( here, '..' ) );

const read = ( ...path ) => readFileSync( join( ...path ) );
const inlineJs = execFileSync( 'php', [ join( here, 'inline-js.php' ), plugin ], { encoding: 'utf8' } );
const pixel = Buffer.from( 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64' );

let body = '';
let script = '';
const files = {
	'/jquery.js': [ 'text/javascript', () => read( here, '../node_modules/jquery/dist/jquery.min.js' ) ],
	'/purify.js': [ 'text/javascript', () => read( plugin, 'assets/js/purify.min.js' ) ],
	'/fancybox.js': [ 'text/javascript', () => read( plugin, 'assets/js/jquery.fancybox.min.js' ) ],
	'/fancybox.css': [ 'text/css', () => read( plugin, 'assets/css/fancybox.min.css' ) ],
	'/inline.js': [ 'text/javascript', () => inlineJs ],
	'/page': [ 'text/html; charset=utf-8', () => `<!DOCTYPE html><title>t</title><link rel="stylesheet" href="/fancybox.css">${ body }
		<script src="/jquery.js"></script><script src="/purify.js"></script><script src="/fancybox.js"></script><script src="/inline.js"></script><script>${ script }</script>` ],
};
const server = createServer( ( req, res ) => {
	const path = req.url.split( '?' )[ 0 ];
	const [ type, content ] = files[ path ] || ( /\.(jpe?g|png)$|^\/get$/i.test( path ) ? [ 'image/png', () => pixel ] : [ 'text/html', () => '<p>a page</p>' ] );
	res.writeHead( 200, { 'Content-Type': type } ).end( content() );
} );
await new Promise( ( done ) => server.listen( 0, '127.0.0.1', done ) );
const { port } = server.address();
const SITE = `http://127.0.0.1:${ port }`;
const OTHER = `http://localhost:${ port }`;

const browser = await puppeteer.launch( {
	...( process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' } ),
	args: [ '--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , MAP localhost 127.0.0.1' ],
} );

let failed = 0;
const check = ( name, ok, detail = '' ) => {
	failed += ok ? 0 : 1;
	console.log( `${ ok ? 'PASS' : 'FAIL' }  ${ name }${ ok || detail === '' ? '' : `  (${ detail })` }` );
};
const wait = ( ms ) => new Promise( ( done ) => setTimeout( done, ms ) );
const image = ( href, attrs = '' ) => `<a href="${ href }" ${ attrs }><img src="/thumb.png" width="60" height="60"></a>`;

/**
 * Open a page with the given markup and URL fragment, do something in it, and
 * report what the lightbox shows. An idle page takes about 0.7 seconds, one with
 * an action 1.7: those are the fixed waits.
 */
async function visit( html, hash = '', act = null, js = '' ) {
	body = html;
	script = js;
	const page = await browser.newPage();
	page.setDefaultTimeout( 15000 );
	const errors = [];
	page.on( 'pageerror', ( e ) => errors.push( e.message ) );
	const started = Date.now();
	try {
		await page.goto( `${ SITE }/page${ hash }` );
		await wait( 700 );
		if ( act ) {
			await act( page );
			await wait( 900 );
		}
		const state = await page.evaluate( () => {
			const fb = window.jQuery.fancyboxforwp.getInstance();
			const frame = document.querySelector( '.fancybox-container iframe' );
			return fb
				? { open: true, type: fb.current?.type, kind: fb.current?.contentType, src: fb.current?.src, index: fb.currIndex, count: fb.group.length, frame: frame ? frame.src : '' }
				: { open: false, frame: '' };
		} );
		return { ...state, ms: Date.now() - started, errors, foreign: state.frame.startsWith( `http://localhost:` ) };
	} catch ( e ) {
		return { open: false, frame: '', ms: Infinity, errors: [ e.message ], foreign: false, stuck: true };
	} finally {
		await page.close().catch( () => {} );
	}
}
const show = ( r ) => JSON.stringify( { ...r, src: String( r.src ).slice( 0, 60 ) } );
const click = ( selector ) => ( page ) => page.click( selector );

try {
	console.log( `Testing ${ plugin }\n\nA URL must not put another site's page in front of the visitor` );
	const frame = `href="${ OTHER }/other" data-type="iframe"`;
	let r;

	r = await visit( `<a ${ frame } data-fancybox="x">x</a>`, '#x' );
	check( 'a link named in the URL', ! r.foreign, show( r ) );

	r = await visit( `${ image( '/a.png', 'class="nolightbox" data-fancybox="a\\62"' ) }<a ${ frame } data-fancybox="ab">x</a>`, '#a\\62' );
	check( 'a gallery name that reads as another one inside a selector', ! r.foreign, show( r ) );
	check( '... and the gallery that was named opens', r.open && r.type === 'image', show( r ) );

	r = await visit( `<a class="fancyboxforwp" href="${ OTHER }/other"><span data-fancybox="x">x</span></a>`, '#x' );
	check( 'an element inside a link', ! r.foreign, show( r ) );

	r = await visit( `<a href="/a.png" data-fancybox="x" data-fancybox-trigger="y">x</a><a ${ frame } data-fancybox="y">y</a>`, '#x' );
	check( 'a link that triggers another one', ! r.foreign, show( r ) );

	// With a named hash, the URL counts every element of the gallery but the lightbox
	// only the links it was bound to, so one number can mean two different items.
	r = await visit( `<b data-fancybox="x">x</b><a href="/a.png" class="g" data-fancybox="x">x</a><a ${ frame } class="g" data-fancybox="x">y</a>`, '#x-2', null, 'jQuery(".g").fancyboxforwp({ hash: "x" });' );
	check( 'a position that means another item in the lightbox', ! r.foreign, show( r ) );

	const film = `<a href="/film.mp4" data-fancybox="x">x</a><a ${ frame } data-fancybox="x">y</a>`;
	const ends = ( page ) => page.evaluate( () => document.querySelector( '.fancybox-video' ).dispatchEvent( new Event( 'ended' ) ) );
	r = await visit( film, '#x', ends );
	check( 'a video that ends', ! r.foreign, show( r ) );
	check( '... and the video stays open', r.open && r.type === 'video', show( r ) );

	const pair = `<a href="/a.png" data-fancybox="x" id="first">x</a><a ${ frame } data-fancybox="x" id="second">y</a>`;
	r = await visit( pair, '#x', async ( page ) => {
		await page.mouse.move( 400, 300 );
		await page.mouse.wheel( { deltaY: 120 } );
	} );
	check( 'the mouse wheel', ! r.foreign, show( r ) );

	console.log( '\nEverything else keeps working' );
	r = await visit( pair, '#x' );
	check( 'a URL opens an image', r.open && r.type === 'image' && r.count === 2, show( r ) );
	r = await visit( '<a href="/inside" data-type="iframe" data-fancybox="x">x</a>', '#x' );
	check( 'a URL opens a page of this site', r.frame === `${ SITE }/inside`, show( r ) );
	r = await visit( '<a href="https://www.youtube.com/watch?v=abcdefghijk" data-fancybox="x">x</a>', '#x' );
	check( 'a URL opens a YouTube video', r.frame.startsWith( 'https://www.youtube-nocookie.com/embed/abcdefghijk' ), show( r ) );
	r = await visit( '<a href="#" id="promo" data-fancybox="promo">x</a>', '#promo', null, `jQuery("#promo").fancyboxforwp({ type: "iframe", src: "${ OTHER }/promo" });` );
	check( 'a URL opens another site\'s page that the site\'s own script chose', r.foreign, show( r ) );
	r = await visit( pair, '', click( '#second' ) );
	check( 'a click opens another site\'s page', r.foreign, show( r ) );
	r = await visit( `<a class="fancyboxforwp" href="${ OTHER }/other" id="own">x</a>`, '', click( '#own' ) );
	check( 'a click on a .fancyboxforwp link does too', r.foreign, show( r ) );
	r = await visit( pair, '#x', click( '[data-fancybox-next]' ) );
	check( 'after a URL opened the gallery, the next arrow still reaches that page', r.foreign, show( r ) );
	r = await visit( pair, '#x', ( page ) => page.keyboard.press( 'ArrowRight' ) );
	check( '... and so does the right arrow key', r.foreign, show( r ) );
	r = await visit( pair, '#x', async ( page ) => {
		const at = await page.$eval( '[data-fancybox-next]', ( el ) => { const b = el.getBoundingClientRect(); return [ b.x + b.width / 2, b.y + b.height / 2 ]; } );
		await page.touchscreen.tap( ...at );
	} );
	check( '... and a tap', r.foreign, show( r ) );
	r = await visit( pair, '#x', async ( page ) => {
		await page.mouse.move( 600, 300 );
		await page.mouse.down();
		await page.mouse.move( 200, 300, { steps: 8 } );
		await page.mouse.up();
	} );
	check( '... and a swipe', r.foreign, show( r ) );
	r = await visit( film, '', async ( page ) => {
		await page.click( 'a' );
		await wait( 900 );
		await ends( page );
	} );
	check( 'a video the visitor opened still moves on to the next item', r.foreign, show( r ) );
	r = await visit( image( '/a.png' ) + image( '/b.png', 'id="b"' ) + image( '/c.png' ), '', click( '#b' ) );
	check( 'a click opens the image that was clicked, in its gallery', r.index === 1 && r.count === 3 && r.src === '/b.png', show( r ) );
	r = await visit( `<a href="/a.png" data-fancybox="it&#39;s &quot;a\\b&quot;">x</a><a href="/b.png" data-fancybox="it&#39;s &quot;a\\b&quot;" id="b">y</a><a href="/c.png" data-fancybox="other">z</a>`, '', click( '#b' ) );
	check( 'quotes and backslashes in a gallery name', r.index === 1 && r.count === 2, show( r ) );

	console.log( '\nFile types' );
	for ( const [ href, kind ] of [
		[ '/a.png', 'image' ], [ '/a.JPG?w=100', 'image' ], [ '/a.jpeg#x', 'image' ], [ '/get?file=a.webp', 'image' ],
		[ `data:image/png;base64,${ pixel.toString( 'base64' ) }`, 'image' ], [ '/a.mp4', 'video' ], [ '/a.webm?x=1#t', 'video' ],
		[ '/get?file=a.mp4', 'video' ], [ '/a.pdf', 'pdf' ], [ '/a.pdf?x=1', 'pdf' ], [ '/a.pdf#page=2', 'pdf' ],
		[ 'https://vimeo.com/12345678', 'video' ], [ 'https://www.google.com/maps/@37.4220041,-122.0833494,17z', 'map' ],
	] ) {
		r = await visit( `<a href="${ href }" data-fancybox="x">x</a>`, '', click( 'a' ) );
		check( `${ href.slice( 0, 60 ) } is ${ kind === 'image' ? 'an' : 'a' } ${ kind }`, r.kind === kind, show( r ) );
	}
	const bound = ( page ) => page.$$eval( '.fancyboxforwp', ( all ) => all.map( ( a ) => `${ a.getAttribute( 'href' ) }:${ a.dataset.type || 'file' }` ).join( ' ' ) );
	let links;
	await visit( [ '/a.png', '/a.jpg?w=1', '/a.jpg?u=/x', '/a.jpg/', '/dir.png/page', '/a.pdf', '/page' ].map( ( h ) => image( h ) ).join( '' ) + '<a><img src="/thumb.png"></a><a class="fancyboxforwp" href="/page2">x</a><a class="fancyboxforwp" href="/a.png?x=1">x</a>', '', async ( page ) => { links = await bound( page ); } );
	check( 'image links are picked up by their extension', links === '/a.png:file /a.jpg?w=1:file /a.pdf:file /page2:iframe /a.png?x=1:file', links );

	console.log( '\nNo link may freeze the page or break the gallery for the others' );
	const long = ( unit, length, end ) => '/x' + unit.repeat( length / unit.length ) + end;
	r = await visit( image( long( '.jpg?', 300000, '/' ) ) );
	check( 'a long link around an image: the page loads', r.ms < 2200, `${ r.ms } ms` );
	r = await visit( `<a class="fancyboxforwp" href="${ long( '.jpg?', 300000, '/' ) }">x</a>` );
	check( 'a long .fancyboxforwp link: the page loads', r.ms < 2200, `${ r.ms } ms` );
	for ( const [ name, href ] of [
		[ 'video', long( '.mp4?', 300000, '&#10;x' ) ],
		[ 'image', long( '.jpg?', 300000, '&#10;x' ) ],
		[ 'PDF', long( '.pdf?', 300000, '&#10;x' ) ],
		[ 'map', 'https://example.org/' + 'google.com/maps/place//@,'.repeat( 1300 ) ],
		[ 'Vimeo', 'https://example.org/' + 'vimeo.com/'.repeat( 30000 ) ],
	] ) {
		r = await visit( `<a href="/a.png" data-fancybox="x" id="a">x</a><a href="${ href }" data-fancybox="x">y</a>`, '', click( '#a' ) );
		check( `a long ${ name } link: another item of the gallery opens`, r.open && r.src === '/a.png' && r.ms < 3200, r.stuck ? r.errors[ 0 ] : `${ r.ms } ms, open: ${ r.open }` );
	}
	r = await visit( `<a href="/a.png" data-fancybox="x" id="a">x</a><a href="https://www.youtube.com/watch?v=abcdefghijk&amp;t=100%" data-fancybox="x">y</a>`, '', click( '#a' ) );
	check( 'a video link with a stray percent sign: another item of the gallery opens', r.open && r.src === '/a.png' && ! r.errors.length, r.errors[ 0 ] || show( r ) );
	r = await visit( `<a href="https://www.youtube.com/watch?v=abcdefghijk&amp;t=100%&amp;start=5" data-fancybox="x">y</a>`, '', click( 'a' ) );
	check( '... and the video itself plays, with its other settings', /embed\/abcdefghijk\?.*start=5/.test( r.frame ), show( r ) );
} finally {
	await browser.close();
	server.close();
}

console.log( failed ? `\n${ failed } failed.` : '\nAll passed.' );
process.exit( failed ? 1 : 0 );
