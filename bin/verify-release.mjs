#!/usr/bin/env node
/**
 * Checks that a published release contains exactly what git says it should.
 *
 *   node bin/verify-release.mjs [version]
 *
 * Run it from a checkout of the version's git tag. It builds the package with
 * bin/package.mjs, then compares it file by file with:
 *
 *   - the zip WordPress.org serves for that version (built from SVN tags/<version>)
 *   - the zip attached to the GitHub release of the same name
 *
 * Without a version argument it checks the version WordPress.org currently serves.
 *
 * Releases are committed to SVN by hand, and the two have drifted before: 3.3.7
 * reached WordPress.org without ever being committed to git, and 3.4.1 shipped while
 * master still said 3.4.0. This turns either mistake into a failed check.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const slug = 'fancybox-for-wordpress';
const repo = process.env.GITHUB_REPOSITORY || 'ColorlibHQ/fancybox-for-wordpress';

async function get( url, headers = {} ) {
	const res = await fetch( url, { headers: { 'User-Agent': `${ slug }-release-check`, ...headers } } );
	if ( ! res.ok ) {
		throw new Error( `${ url } answered ${ res.status }` );
	}
	return res;
}

function hashTree( root ) {
	const files = new Map();
	const walk = ( dir ) => {
		for ( const name of readdirSync( dir ) ) {
			const path = join( dir, name );
			if ( statSync( path ).isDirectory() ) {
				walk( path );
			} else {
				files.set( relative( root, path ), createHash( 'sha256' ).update( readFileSync( path ) ).digest( 'hex' ) );
			}
		}
	};
	walk( root );
	return files;
}

function compare( label, expected, actual ) {
	const problems = [];
	for ( const [ file, hash ] of expected ) {
		if ( ! actual.has( file ) ) {
			problems.push( `missing    ${ file }` );
		} else if ( actual.get( file ) !== hash ) {
			problems.push( `different  ${ file }` );
		}
	}
	for ( const file of actual.keys() ) {
		if ( ! expected.has( file ) ) {
			problems.push( `extra      ${ file }` );
		}
	}

	if ( problems.length ) {
		console.error( `\n  FAIL  ${ label } does not match the git tag:` );
		problems.sort().forEach( ( p ) => console.error( `          ${ p }` ) );
		return false;
	}
	console.log( `  ok    ${ label } matches the git tag (${ actual.size } files)` );
	return true;
}

async function unzipFrom( url, into, headers ) {
	const zip = join( into, 'download.zip' );
	writeFileSync( zip, Buffer.from( await ( await get( url, headers ) ).arrayBuffer() ) );
	execFileSync( 'unzip', [ '-q', zip, '-d', into ] );
	rmSync( zip );
	// The whole archive: a file beside the plugin directory does not belong there either.
	return new Map( [ ...hashTree( into ) ].map( ( [ file, hash ] ) => [
		file.startsWith( `${ slug }/` ) ? file.slice( slug.length + 1 ) : `../${ file }`,
		hash,
	] ) );
}

let version = process.argv[ 2 ];
if ( ! version ) {
	const info = await ( await get( `https://api.wordpress.org/plugins/info/1.0/${ slug }.json` ) ).json();
	version = info.version;
	console.log( `WordPress.org serves ${ version }` );
}

const tmp = mkdtempSync( join( tmpdir(), 'fbfw-release-' ) );
let ok = true;

try {
	// package.mjs refuses to build unless every version field agrees, so a
	// successful build also proves this checkout really is <version>.
	execFileSync( process.execPath, [ 'bin/package.mjs' ], { stdio: 'pipe' } );
	const built = JSON.parse( readFileSync( 'package.json', 'utf8' ) ).version;
	if ( built !== version ) {
		throw new Error( `this checkout builds ${ built }, not ${ version }. Check out the ${ version } tag first.` );
	}
	const expected = hashTree( join( 'build', slug ) );
	console.log( `  built ${ version } from git (${ expected.size } files)` );

	const wporg = mkdtempSync( join( tmp, 'wporg-' ) );
	ok = compare( 'WordPress.org download', expected, await unzipFrom( `https://downloads.wordpress.org/plugin/${ slug }.${ version }.zip`, wporg ) ) && ok;

	const auth = process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${ process.env.GITHUB_TOKEN }` } : {};
	const release = await ( await get( `https://api.github.com/repos/${ repo }/releases/tags/${ version }`, auth ) ).json();
	const asset = release.assets.find( ( a ) => a.name.endsWith( '.zip' ) );
	if ( ! asset ) {
		throw new Error( `GitHub release ${ version } has no zip attached` );
	}
	const github = mkdtempSync( join( tmp, 'github-' ) );
	ok = compare( `GitHub release asset ${ asset.name }`, expected, await unzipFrom( asset.browser_download_url, github ) ) && ok;
} catch ( e ) {
	console.error( `\n  ERROR ${ e.message }` );
	ok = false;
} finally {
	rmSync( tmp, { recursive: true, force: true } );
}

if ( ! ok ) {
	process.exit( 1 );
}
console.log( `\nRelease ${ version } is consistent everywhere.` );
