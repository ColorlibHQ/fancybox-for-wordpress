# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`FancyBox for WordPress` — a WordPress.org plugin (slug `fancybox-for-wordpress`, text domain `mfbfw`) by Colorlib that wires fancyBox 3 into any WordPress site. Requires PHP 7.4+ / WP 5.6+.

PHP/CSS/JS are edited directly rather than compiled. The tooling and the tests live only in the [GitHub repo](https://github.com/ColorlibHQ/fancybox-for-wordpress) and is excluded from the distributed package, so it is absent from a working copy unzipped from WordPress.org.

```bash
npm install && composer install

npm run build:assets     # regenerate the .min files (REQUIRED after editing a source asset)
npm run verify:assets    # fail if a .min file is stale or DOMPurify is not the pinned npm release — CI enforces this
npm test                 # what links can and cannot make the lightbox do, in headless Chrome (no WordPress needed)
npm run i18n             # regenerate .pot, .mo and .l10n.php (needs wp-cli on PATH)
npm run package          # build build/fancybox-for-wordpress-<version>.zip
npm run release:check    # verify:assets + composer lint + tests + package
npm run verify:release   # from a tag checkout: WordPress.org zip and GitHub release asset == the tag's build
composer phpcs           # escaping, sanitisation, nonces, i18n, PHP 7.4+ compatibility
composer lint            # php -l across every file
```

`.distignore` is the **single source of truth** for what ships. `bin/package.mjs` and the deploy workflow both feed it to `rsync --exclude-from`, so a local build and a published release contain the same files. Do not introduce a second exclude list — the old `Gruntfile.js` had one and it had to be hand-synced.

Two guards worth knowing about, because both encode mistakes that actually happened:

- **`verify:assets`** rebuilds each `.min` file into a temp location and byte-compares. The minified assets are what visitors get (`mfbfw_asset_suffix()` only serves sources under `SCRIPT_DEBUG`), so editing `fancybox.css` without rebuilding silently ships the old stylesheet.
- **`package`** refuses to build unless the plugin header, `FBFW_VERSION`, the readme `Stable tag` and `package.json` all agree, and fails if a dev file lands in the zip.

### Releasing

Git is the source of truth. 3.3.7 shipped to WordPress.org and was never committed to git, and 3.4.1 shipped while `master` still said 3.4.0, so the release order is fixed: merge to `master`, `gh release create X <zip> --target master --latest` (zip built from `master`, no `v` prefix), and only then commit **that release zip's contents** to SVN trunk and `tags/X` in one revision. Never copy the repo root into SVN.

The SVN step is manual for now. `.github/workflows/deploy.yml` runs a pre-flight on every tag push (assets current, versions agree, tag equals version), but its Publish job runs only when the repository variable `WPORG_SVN_DEPLOY` is `true` and the `SVN_USERNAME` / `SVN_PASSWORD` secrets exist. Neither is set, which keeps a tag push green instead of failing at the credentials step on every release.

`.github/workflows/release-check.yml` ("WordPress.org matches git") runs daily. It rebuilds the version WordPress.org serves from its git tag and compares it file by file with the WordPress.org download and the GitHub release asset (`bin/verify-release.mjs`). A readme-only SVN edit, such as bumping `Tested up to` in a tag, fails it until the change is in git and released. Run it by hand after an SVN commit, once the WordPress.org zip has regenerated.

PHP cross-version checks use **PHPCompatibility 10 (alpha)**. The stable 9.3.5 knows nothing after PHP 7.4, so it passed a PHP 8.1 behaviour change (`html_entity_decode()` default flags) that 10 caught. Move to 10.0 stable when it ships; the `@alpha` flags in `composer.json` are the only reason the alpha resolves. PHP_CodeSniffer stays on 3.x until WPCS supports 4.

Dependabot (`.github/dependabot.yml`) opens weekly grouped PRs for npm, Composer and Actions. All of them are build tooling; the runtime libraries (DOMPurify, fancyBox, the jQuery UI stylesheet) are vendored files and must be updated by hand. DOMPurify is also a dev dependency, pinned to the exact version that is bundled, so Dependabot reports new releases; its PR fails `verify:assets` until the two files are copied over.

`phpcs.xml.dist` deliberately runs a **subset** of the WordPress standard. The full `WordPress` ruleset reports 293 violations here, all of them whitespace, array alignment or missing docblocks, and zero security/i18n/compatibility problems. The rules kept are the ones that catch real defects; see the file's own `<description>` for how to adopt full formatting later.

## Development workflow

The repo directory *is* the plugin directory. To exercise changes, symlink it into a WordPress install — the sibling Colorlib plugins in the user's Local WP site follow this convention:

```bash
ln -s "/Users/silkalns/Fresh Projects/fancybox-for-wordpress" \
      "/Users/silkalns/Local Sites/local-wp/app/public/wp-content/plugins/fancybox-for-wordpress"
```

Run the official `plugin-check` plugin against `build/fancybox-for-wordpress` before shipping.

Settings live at **Settings → Fancybox for WP** (`options-general.php?page=fancybox-for-wordpress`).

### Checking PHP diagnostics without WordPress

`npm test` covers the browser side only (`tests/lightbox.mjs`, with the inline script from `tests/inline-js.php`; pass it a path to run it on another version, such as the last release). The PHP side has no suite, but the plugin can be loaded under plain PHP CLI against a stub of the ~60 WordPress functions it uses, which surfaces warnings/deprecations across settings states (fresh install, legacy option array, corrupted option row). This is how the PHP 8 defects fixed in 3.4.0 were found and verified — the scenarios that matter are *fresh front-end request* and *legacy option array on a front-end request*, because those are the paths where the settings array is least complete. Lint at minimum:

```bash
find . -name "*.php" -exec php -l {} \;
node --check assets/js/admin.js
```

### Version bumps touch three places, and they must agree

1. `fancybox.php` header `* Version:`
2. `fancybox.php` `define( 'FBFW_VERSION', ... )`
3. `readme.txt` `Stable tag:` (plus a new `== Changelog ==` entry)

`mfbfw_maybe_upgrade_settings()` compares the stored `mfbfw_active_version` against `FBFW_VERSION`; if the constant lags the header, the migration never runs.

## Architecture

### Settings flow through one schema

[`mfbfw_option_schema()`](fancybox.php) is the single source of truth. Each option declares a type (`toggle`, `color`, `int`, `float`, `choice`, `js`) and a default, and that table drives three things:

- `mfbfw_defaults()` — the defaults array.
- `mfbfw_sanitize_fancy_options()` — the save-time allow-list (`pre_update_option` via `register_setting`). Keys not in the schema are **dropped**.
- `mfbfw_get_settings()` — the read-time normalizer. Always returns a complete array with every value coerced to its declared type, so output code never has to guard.

**Every consumer must go through `mfbfw_get_settings()`**, never `get_option( 'mfbfw' )` directly. The `$mfbfw` global still exists for third-party readers and is populated from it.

For checkbox options use **`mfbfw_is_on( $key )`**, never a bare `isset()`. Toggles are stored as `'on'` / `''`, and a plain `isset()` is always true once the key exists — that bug silently disabled the Overlay, Title and Zoom On Click settings until 3.4.0.

Adding a setting = one schema entry + one field in the relevant `lib/admin-tab-*.php` partial. Nothing else. A schema key with no matching form field gets reset to its default on every save (only `copyTitleFunction` is deliberately in that state).

Legacy FancyBox 1.x keys (`borderRadius`, `shadowSize`, `easing`, …) are marked `'optional' => true`: absent from defaults, but preserved on read and on save so upgraded sites keep their styling.

### The front end: PHP settings → inline CSS + JS

`mfbfw_enqueue_scripts()` attaches an inline stylesheet and script to the `fancybox-for-wp` handles with `wp_add_inline_style()` / `wp_add_inline_script()`, so they always follow the library. Never echo `<script>` or `<style>` directly: WordPress.org review rejects it. Generation is delegated to focused helpers, and this is where nearly every front-end bug lives:

| Helper | Produces |
| --- | --- |
| `mfbfw_build_css()` | the inline stylesheet |
| `mfbfw_build_inline_js()` | the inline script, assembled from the helpers below |
| `mfbfw_build_options()` | the fancyBox option object — scalars as JSON, functions as raw JS |
| `mfbfw_thumbnail_selector_js()` | which `<a>` elements become lightbox links |
| `mfbfw_gallery_js()` | the 5-way `galleryType` branch that assigns `data-fancybox` groups |
| `mfbfw_caption_js()` / `mfbfw_after_load_js()` / `mfbfw_title_copy_js()` | the caption/title callbacks |

Scalar options are `wp_json_encode()`d rather than interpolated by hand; function-valued options are assigned onto the object afterwards. Keep that split — hand-interpolating a scalar is how the unquoted `animationDuration` JS injection happened.

`mfbfw_is_enabled()` centralizes the "should this run at all" checks (mobile, WooCommerce shop/product) and is filterable via `mfbfw_is_enabled`.

### The vendored library is namespaced

[assets/js/jquery.fancybox.js](assets/js/jquery.fancybox.js) is fancyBox **v3.5.7** with the jQuery plugin name rewritten from `fancybox` to **`fancyboxforwp`** throughout (~94 sites) so it cannot collide with a theme's or another plugin's bundled copy. CSS class names are *not* renamed — they keep the upstream `fancybox-` prefix.

**Upgrading the library means re-applying that rename and the security patches below**, then regenerating `jquery.fancybox.min.js`.

The file also carries security changes that upstream does not have (CVE-2026-96571, 3.4.3). Anything read from a link is untrusted, because comment authors control `href` and post authors control `data-*`. Options passed in JavaScript are the site's own and stay trusted: since 3.4.4 an element-opened slide carries two flags, `untrusted` for everything read from the element (captions, thumbs, download link) and `untrustedContent`, set only when its `src` came from `data-src` or `href`. HTML, Ajax and inline content follow `untrustedContent`, so `.fancyboxforwp({ src: ... })` on a site's own element can open a form again (issue #116). `pickElementOptions()` allow-lists per-link options, `isSafeUrl()` refuses unsafe schemes, `sanitizeHtml()` applies the `elementHtmlRules` allow-list to captions and HTML or Ajax slides, `getInlineContent()` never parses HTML, `isHeldBack()` stops a URL hash opening another site's page, video template values are escaped, and thumbnails are built through the DOM. Do not add a template, `parentEl` or `media`-style option to `elementOptionTypes`.

Two rules since 3.4.6. **What may open is decided from the item, never from the link that led to it**: until then `triggerFromUrl()` checked the link the hash names, and a nested element, a trigger link, a gallery name with a backslash, a video that ended and the mouse wheel all reached a different item. An instance opened by the hash now carries `openedByUrl` until the first click, tap or key press inside it, and `isHeldBack( pos )` is asked before the first item and in `jumpTo()`. **No pattern that runs on a link may match "the rest of the URL" before `$`**: unanchored, that is quadratic, and one 300 KB `href` froze the page for seconds. End the pattern at the `?` or `#` instead (`mfbfw_extension_test_js()` in PHP, lookaheads in `addContent()`), or cap the length as the provider matchers do.

### Assets

Minified files ship by default; `SCRIPT_DEBUG` switches to the readable sources via `mfbfw_asset_suffix()`. Both variants must exist for every asset:

| Source | Minified | Regenerate with |
| --- | --- | --- |
| `assets/js/jquery.fancybox.js` | `jquery.fancybox.min.js` | `npx terser@5 <src> --compress --mangle --comments '/^!\|licen[cs]e\|fancyBox v/i' -o <out>` |
| `assets/css/fancybox.css` | `fancybox.min.css` | `node bin/minify-css.mjs <src> <out>` (the clean-css library at level 2, byte-identical to `cleancss -O2`) |
| `assets/js/purify.js` | `purify.min.js` | set the exact version in `package.json`, `npm install`, then copy both files from `node_modules/dompurify/dist`, stripping the `sourceMappingURL` comments |

After minifying, verify the namespace survived and the selector counts match:

```bash
node -e 'const $=require("jquery");' # or load in jsdom and assert typeof $.fn.fancyboxforwp === "function"
grep -o "fancybox-content" assets/css/fancybox.css | wc -l   # must equal the .min.css count
```

`assets/images/` was removed in 3.4.0 — all 22 files were FancyBox 1.x sprites that nothing referenced. fancyBox 3 draws its chrome with inline SVG.

### Admin UI

`mfbfw_admin_menu()` requires [admin.php](admin.php), which renders a jQuery UI Tabs container and requires six partials from [lib/](lib/).

[lib/admin-head.php](lib/admin-head.php) runs first and defines **ambient variables the partials depend on** — `$mfbfw_settings` (from `mfbfw_get_settings()`), plus `$mfbfw_transition_types`, `$mfbfw_overlay_opacities`, `$mfbfw_durations`, `$mfbfw_slide_effects`. Partials are not self-contained.

Field markup follows a consistent pattern — an `.epsilon-toggle` block for booleans, `<select>` driven by one of the head arrays for enumerations, `.color-btn` for `wpColorPicker`, `.slider-horizontal` for jQuery UI sliders, `.start-editing` + `<textarea>` for CodeMirror fields. Copy an existing row rather than inventing new markup. Textareas use `esc_textarea()`.

[assets/js/admin.js](assets/js/admin.js) initializes tabs, pickers, sliders and CodeMirror, and drives dependent-block visibility. Strings come from the localized `fbfwAdmin` object — no inline `on*` handlers.

## Security surface

Releases 3.3.4 – 3.4.0 were dominated by security fixes. The risky code is structural:

- **Caption/title XSS.** DOMPurify (currently **3.5.0**, bundled) is a hard dependency of the `fancybox-for-wp` script handle. The generated `caption`, `afterLoad` and title-copy JS all route user HTML through `jQuery.fancyboxforwp.sanitize()`, which applies the `elementHtmlRules` allow-list and falls back to `jQuery("<div>").text(x).html()`. Do not go back to DOMPurify's plain `html` profile: it keeps `<style>`, form controls and `style=`, which a Contributor can reach through `data-caption`. **Never remove either path.** Keep DOMPurify current — 3.1.6 shipped for a year while vulnerable to CVE-2025-26791.
- **Generated CSS is not escapable by `esc_html()`.** It only blocks `<`; a colour value can still close its declaration block. This is why colours go through `mfbfw_sanitize_hex_color()` and sizes through the `int` schema type. Never interpolate an unvalidated value into `mfbfw_build_css()`.
- **Intentional raw-JS injection.** `customExpression`, `extraCallsData` and the five `callbackOn*` settings are echoed through `html_entity_decode()` unescaped. Deliberate feature, gated at save on `unfiltered_html` (`mfbfw_can_edit_scripts()`, because a multisite site administrator holds `manage_options`) and `wp_strip_all_tags()`. Don't "fix" it by escaping — that breaks the feature — but don't widen it either.
- Every PHP file starts with `defined( 'ABSPATH' ) || exit;`. Keep that on new files.
- No external asset hosts. WordPress.org forbids CDN-loaded resources; the jQuery UI stylesheet is bundled at `assets/css/jquery-ui.css`. Its `url(img/…)` theme-image references were stripped — those files were never in the repo and only resolved on the CDN. If you re-import that stylesheet from upstream, strip them again or the settings screen 404s.

### Known, deliberately unfixed

`plugin-check` 2.2.0 reports three warnings, all `trademarked_term` ("WordPress" in the grandfathered plugin name and slug), and **zero errors**. `hexTorgba()` is a deliberate BC shim, and `load_plugin_textdomain()` carries a `phpcs:ignore` because it is required (see Localization).

## Compatibility branches to preserve

Escape hatches that regressions tend to erase: `disableOnMobile` (checked server-side *and* re-checked in the browser, because a full-page cache can serve a desktop render to a phone), `nojQuery` (drops the jQuery dependency for troubleshooting), and the WooCommerce suppression in `mfbfw_is_enabled()`. The thumbnail selector's `.not('.envira-gallery-link').not('.ngg-simplelightbox')` exclusions avoid double-lightboxing with Envira and NextGen Gallery.

Option values are stored as strings (`'on'` / `''`, numeric strings for sizes) — `mfbfw_defaults()` deliberately casts numerics back to strings so strict comparisons in older themes keep working.

## Localization

Text domain is **`fancybox-for-wordpress`** — it must stay equal to the WordPress.org slug. WordPress resolves language packs as `{domain}-{locale}.mo`, and wp.org publishes them as `{slug}-{locale}`; when the two diverged (the domain was `mfbfw` until 3.4.0) **no community translation ever loaded**, despite 63 locales having work on translate.wordpress.org. Never rename the domain.

Loaded via `mfbfw_textdomain()` on `init` — earlier triggers WP 6.7+ `_load_textdomain_just_in_time` notices. `load_plugin_textdomain()` is still required despite `plugin-check` calling it discouraged: `WP_Textdomain_Registry::get_path_from_lang_dir()` searches `WP_LANG_DIR/plugins` and only falls back to a plugin's own `languages/` via the custom path that function registers. Dropping it would orphan the bundled files.

That fallback order also means **a wp.org language pack always beats a bundled file**, so bundling can never hold a locale back.

What ships in [languages/](languages/):

- `fancybox-for-wordpress.pot` — regenerate with `wp i18n make-pot . languages/fancybox-for-wordpress.pot --slug=fancybox-for-wordpress --exclude=assets/js/jquery.fancybox.js,assets/js/jquery.fancybox.min.js,assets/js/purify.js,assets/js/purify.min.js` (excluding the vendored libraries matters — otherwise their strings pollute the template).
- `.po` + `.mo` + `.l10n.php` for **de_DE, ja, pl_PL only**. Those three have no wp.org language pack, so the bundled copy is the sole source. Regenerate the fast format with `wp i18n make-php languages`; WP 6.5+ prefers `.l10n.php` and falls back to `.mo`, so ship both.

Before bundling a locale, check whether wp.org already ships a pack — `https://api.wordpress.org/translations/plugins/1.0/?slug=fancybox-for-wordpress&version=<v>`. If a pack exists, don't bundle; the pack wins and is usually more complete.

Strings go through `esc_html_e()` / `esc_html__()`, or `wp_kses_post( __( ... ) )` when they contain markup. Note `mfbfw` survives as the option name, function prefix, nonce and settings-group — only the *text domain* changed, so never blanket-replace the token.
