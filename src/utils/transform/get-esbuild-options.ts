import { extname } from 'node:path';
import { Json } from '../json';
import type { SourceMap, Transformed } from '../../types';
import type { TransformOptions, TransformResult } from 'esbuild';

export const baseConfig = Object.freeze({
	target: `node${process.versions.node}`,
	// esbuild's compat table lacks source phase imports for Node, but every supported Node (>=24.11.1) handles them natively
	supported: { 'import-source': true },
	// "default" tells esbuild to infer loader from file name
	// https://github.com/evanw/esbuild/blob/4a07b17adad23e40cbca7d2f8931e8fb81b47c33/internal/bundler/bundler.go#L158
	loader: 'default'
} satisfies TransformOptions);

// match Node.js debugger flags
// https://nodejs.org/api/cli.html#--inspecthostport
const NODE_DEBUGGER_FLAG_REGEX = /^--inspect(?:-brk|-port|-publish-uid|-wait)?(?:=|$)/;
const NODE_ENABLE_SOURCE_MAPS_FLAG_REGEX = /^--enable-source-maps(?:=|$)/;
const isNodeDebuggerEnabled = process.execArgv.some(flag => NODE_DEBUGGER_FLAG_REGEX.test(flag));
const isNodeSourceMapsEnabled = process.execArgv.some(flag => NODE_ENABLE_SOURCE_MAPS_FLAG_REGEX.test(flag));
const isV8CoverageEnabled = Boolean(process.env['NODE_V8_COVERAGE']);
const isForcedSourceMapsEnabled = process.env['TSNODE_SOURCE_MAPS'] === '1';
const shouldGenerateSourceMaps = isNodeDebuggerEnabled || isNodeSourceMapsEnabled || isV8CoverageEnabled || isForcedSourceMapsEnabled;

export const cacheConfig = {
	...baseConfig,
	// Source map generation/parsing is expensive and only needed when
	// debugging, collecting coverage, or explicitly requested.
	sourcemap: shouldGenerateSourceMaps,
	/**
	 * Improve performance by only generating sourcesContent
	 * when V8 coverage is enabled or Node.js debugger is enabled
	 *
	 * https://esbuild.github.io/api/#sources-content
	 */
	sourcesContent: isV8CoverageEnabled || isNodeDebuggerEnabled,
	/**
	 * Smaller output for cache and marginal performance improvement:
	 * https://twitter.com/evanwallace/status/1396336348366180359?s=20
	 *
	 * minifyIdentifiers is disabled because debuggers don't use the
	 * `names` property from the source map
	 *
	 * minifySyntax is disabled because it does some tree-shaking
	 * eg. unused try-catch error variable
	 */
	minifyWhitespace: true,
	/**
	 * esbuild renames variables even if minification is not enabled
	 * https://esbuild.github.io/try/#dAAwLjE5LjUAAGNvbnN0IGEgPSAxOwooZnVuY3Rpb24gYSgpIHt9KTs
	 */
	keepNames: true
} satisfies TransformOptions;

/** Extracts the pathname from a URL-like string, removing any query parameters.
 * @param value The URL-like string.
 * @returns The pathname without query parameters.
 */
const getPathname = (value: string) => {
	const queryIndex = value.indexOf('?');

	return queryIndex === -1 ? value : value.slice(0, queryIndex);
};

/** Patches the `sourcefile` option in the transform options to ensure it has an extension.
 * @param options The transform options.
 * @returns The original `sourcefile` value before patching.
 */
export const patchSourcefileOption = (options: TransformOptions) => {
	const originalSourcefile = options.sourcefile;

	// esbuild errors to detect loader when a file doesn't have an extension
	if (originalSourcefile && extname(getPathname(originalSourcefile)).length === 0) { options.sourcefile += '.js' }

	return originalSourcefile;
};

/** Patches the transform result to replace the sourcefile with the original sourcefile if it was modified.
 * @param result The transform result from esbuild.
 * @param sourcefile The potentially patched sourcefile.
 * @param originalSourcefile The original sourcefile before patching.
 * @returns The transformed result with the source map updated.
 */
export const patchTransformResult = (result: TransformResult, sourcefile: string | undefined, originalSourcefile: string | undefined): Transformed => {
	let sourceMap: SourceMap | undefined;

	if (result.map) {
		if (sourcefile !== originalSourcefile) {
			const serializedSourcefile = Json.serialize(sourcefile);
			const serializedOriginalSourcefile = Json.serialize(originalSourcefile);

			if (serializedSourcefile !== undefined && serializedOriginalSourcefile !== undefined) {
				result.map = result.map.replace(serializedSourcefile, serializedOriginalSourcefile);
			}
		}

		// esbuild owns this JSON string and guarantees the source-map schema in TransformResult.
		sourceMap = Json.parse<SourceMap>(result.map);
	}

	return { code: result.code, map: sourceMap };
};

/** Patches the transform options to ensure the sourcefile has an extension and returns a function to patch the transform result.
 * @param options The transform options.
 * @returns A function that patches the transform result with the original sourcefile.
 */
export const patchOptions = (options: TransformOptions) => {
	const originalSourcefile = patchSourcefileOption(options);

	return (result: TransformResult) => patchTransformResult(result, options.sourcefile, originalSourcefile);
};
