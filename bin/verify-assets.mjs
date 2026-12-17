#!/usr/bin/env node
/**
 * Fails if a committed *.min.* file is out of date with its source.
 *
 * The minified assets are what actually ship (mfbfw_asset_suffix() only serves the
 * readable sources under SCRIPT_DEBUG), so an edit to fancybox.css that forgets the
 * rebuild silently ships the old stylesheet to every visitor. This rebuilds each
 * pair into a temp file and byte-compares.
 *
 * DOMPurify is not built here. Both of its files must equal the npm release that
 * package.json pins, apart from the sourceMappingURL comment.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PAIRS = [
	{
		source: 'assets/js/jquery.fancybox.js',
		minified: 'assets/js/jquery.fancybox.min.js',
		build: (src, out) => [
			'terser',
			[ src, '--compress', '--mangle', '--comments', '/^!|licen[cs]e|fancyBox v/i', '-o', out ],
		],
	},
	{
		source: 'assets/css/fancybox.css',
		minified: 'assets/css/fancybox.min.css',
		build: ( src, out ) => [ process.execPath, [ 'bin/minify-css.mjs', src, out ] ],
	},
];

const tmp = mkdtempSync( join( tmpdir(), 'fbfw-assets-' ) );
let failed = 0;

try {
	for ( const pair of PAIRS ) {
		const out = join( tmp, pair.minified.replace( /\//g, '_' ) );
		const [ cmd, args ] = pair.build( pair.source, out );

		try {
			// A bare name is a package binary; an absolute path (node itself) runs as is.
			const bin = cmd.startsWith( '/' ) || /^[A-Za-z]:/.test( cmd ) ? cmd : join( 'node_modules', '.bin', cmd );
			execFileSync( bin, args, { stdio: 'pipe' } );
		} catch ( e ) {
			console.error( `  ERROR  ${ pair.minified } — could not build it. Did you run \`npm install\`?` );
			failed++;
			continue;
		}

		const fresh = readFileSync( out );
		let committed;
		try {
			committed = readFileSync( pair.minified );
		} catch {
			console.error( `  STALE  ${ pair.minified } is missing — run \`npm run build:assets\`` );
			failed++;
			continue;
		}

		if ( fresh.equals( committed ) ) {
			console.log( `  ok     ${ pair.minified } (${ committed.length } bytes) matches ${ pair.source }` );
		} else {
			console.error(
				`  STALE  ${ pair.minified } does not match ${ pair.source } ` +
				`(committed ${ committed.length } bytes, rebuild ${ fresh.length }) — run \`npm run build:assets\``
			);
			failed++;
		}
	}
} finally {
	rmSync( tmp, { recursive: true, force: true } );
}

const { version } = JSON.parse( readFileSync( 'node_modules/dompurify/package.json', 'utf8' ) );
for ( const name of [ 'purify.js', 'purify.min.js' ] ) {
	const upstream = readFileSync( `node_modules/dompurify/dist/${ name }`, 'utf8' ).replace( /^\/\/# sourceMappingURL=.*\n?/m, '' );
	if ( readFileSync( `assets/js/${ name }`, 'utf8' ).trimEnd() === upstream.trimEnd() ) {
		console.log( `  ok     assets/js/${ name } is DOMPurify ${ version }` );
	} else {
		console.error( `  STALE  assets/js/${ name } is not the DOMPurify ${ version } that package.json pins` );
		failed++;
	}
}

if ( failed ) {
	console.error( `\n${ failed } asset(s) out of date.` );
	process.exit( 1 );
}
console.log( '\nAll assets are current.' );
