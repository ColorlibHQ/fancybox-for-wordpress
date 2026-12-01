#!/usr/bin/env node
/**
 * Minifies a stylesheet with clean-css at level 2: `node bin/minify-css.mjs <src> <out>`.
 *
 * Calls the library instead of clean-css-cli, whose file watching and wildcard
 * dependencies (chokidar, glob 7) were never used here and were where the
 * Dependabot alerts came from. The output is byte-identical to `cleancss -O2`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import CleanCSS from 'clean-css';

const [ source, output ] = process.argv.slice( 2 );
if ( ! source || ! output ) {
	console.error( 'Usage: node bin/minify-css.mjs <source.css> <output.css>' );
	process.exit( 2 );
}

const result = new CleanCSS( { level: 2 } ).minify( readFileSync( source, 'utf8' ) );
for ( const warning of result.warnings ) {
	console.warn( `warning: ${ warning }` );
}
if ( result.errors.length ) {
	console.error( result.errors.join( '\n' ) );
	process.exit( 1 );
}
writeFileSync( output, result.styles );
