// Bundles the panel (composer, styles, fonts) into dist/webview, between Joplin's build steps.
import { build } from 'esbuild';

await build({
	entryPoints: ['webview/panel.js', 'webview/panel.css'],
	bundle: true,
	outdir: 'dist/webview',
	format: 'iife',
	target: 'chrome120',
	minify: false,
	loader: { '.ttf': 'file' },
	assetNames: 'fonts/[name]',
	logLevel: 'warning',
});
