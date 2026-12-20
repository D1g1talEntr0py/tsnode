import { createRequire, stripTypeScriptTypes } from 'node:module';
import { noop } from '../constants';
import { extname } from 'node:path';
import cache from './cache';
import { Json, type JsonString } from '../json';
import { cacheConfig, patchSourcefileOption, patchTransformResult } from './get-esbuild-options';
import type { CachedTransformOptions, Transformed } from '../../types';
import type { TransformOptions } from 'esbuild';

type EsbuildModule = typeof import('esbuild');
type MutableTransformFailure = Error & { errors?: unknown[], warnings?: unknown[] };

let loadModule: NodeJS.Require | undefined;

/** Gets the Node.js require function for the current module.
 * @returns The Node.js require function for the current module.
 */
const getLoadModule = () => loadModule ??= createRequire(import.meta.url);

// Resolving esbuild's package.json costs ~1ms and is only needed once an esbuild transform actually happens, which the native-strip path never reaches.
let esbuildVersionSalt: string | undefined;

/** Gets the esbuild version salt for caching purposes.
 * @returns The esbuild version salt.
 */
const getEsbuildVersionSalt = () => esbuildVersionSalt ??= `-${(getLoadModule()('esbuild/package.json') as { version: string }).version}`;

let esbuildModule: EsbuildModule | undefined;

/** Gets the esbuild module synchronously.
 * @returns The esbuild module.
 */
const getEsbuildModuleSync = () => esbuildModule ??= getLoadModule()('esbuild') as EsbuildModule;

/** Checks if the given error is a transform failure.
 * @param error The error to check.
 * @returns True if the error is a transform failure, false otherwise.
 */
const isTransformFailure = (error: unknown): error is MutableTransformFailure => {
	return error === null || typeof error !== 'object' ? false : Error.isError(error) && 'errors' in error && Array.isArray(error.errors) && 'warnings' in error && Array.isArray(error.warnings);
};

/** Generates a hash for the given string using the FNV-1a algorithm.
 * @param value The string to hash.
 * @returns The bucket hash as a base-36 string.
 */
const bucket = (value: string) => {
	let hash = 2166136261;

	for (let index = 0, length = value.length; index < length; index += 1) { hash = Math.imul(hash ^ value.charCodeAt(index), 16777619) }

	return (hash >>> 0).toString(36);
};

// The stripper (amaro) ships with Node, so its output is tied to the Node version
const stripVersionSalt = `-strip-${process.versions.node}`;

/** Strips TypeScript types from the given code quietly, suppressing warnings.
 * @param code The TypeScript source code to strip.
 * @returns The stripped code.
 */
const stripTypeScriptTypesQuietly = (code: string) => {
	const emitWarning = process.emitWarning;
	process.emitWarning = noop;

	try { return stripTypeScriptTypes(code, { mode: 'strip' }) } finally { process.emitWarning = emitWarning }
};

/**
 * Type stripping via Node's built-in stripper. Output is disk-cached so
 * warm runs skip amaro's WASM initialization entirely. Output doesn't
 * depend on the file path (no source map is generated), so the hash
 * doesn't include it, deduplicating identical sources.
 * @param code The TypeScript source code to strip.
 * @returns The stripped code, or undefined when the syntax requires transformation.
 */
export const stripTypes = (code: string): Transformed | undefined => {
	const hash = `v3-${bucket(code)}${stripVersionSalt}`;
	const identity = [ code, stripVersionSalt ];
	const cached = cache.get(hash, identity);

	if (cached) { return cached.code === undefined ? undefined : cached }

	let output: string;
	try { output = stripTypeScriptTypesQuietly(code) } catch (error) {
		if (!Error.isError(error) || !('code' in error) || error.code !== 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX') { throw error }

		// Only the native decision is source-specific. The fallback still checks its full compiler identity.
		cache.set(hash, { unsupported: true, identity });
		return undefined;
	}

	const stripped = { code: output, identity };
	cache.set(hash, stripped);
	return stripped;
};

/** Extracts the pathname from a URL-like string, removing the query string if present.
 * @param value The URL-like string.
 * @returns The pathname without the query string.
 */
const getPathname = (value: string) => {
	const queryIndex = value.indexOf('?');

	return queryIndex === -1 ? value : value.slice(0, queryIndex);
};

/** Determines if the sourcefile option needs to be patched.
 * @param sourcefile The sourcefile option value.
 * @returns True if the sourcefile needs to be patched, false otherwise.
 */
const needsSourcefilePatch = (sourcefile: string | undefined) => !sourcefile ? false : extname(getPathname(sourcefile)).length === 0;

let defaultOptionsIdentity: string | undefined;

/** Determines the identity of a regular expression.
 * @param value The regular expression.
 * @returns An array containing the source and flags of the regular expression, or undefined if not a RegExp.
 */
const expressionIdentity = (value: RegExp | undefined) => value instanceof RegExp ? [value.source, value.flags] : undefined;

/** Determines if an option is a custom option.
 * @param option The option name.
 * @returns True if the option is custom, false otherwise.
 */
const isCustomOption = (option: string) => option !== 'sourcefile' && option !== 'tsconfigRaw';

/** Determines the identity of custom options.
 * @param options The transform options.
 * @returns A JSON string representing the identity of the custom options, or undefined if not cacheable.
 */
const getCustomOptionsIdentity = (options: TransformOptions): JsonString<unknown> | undefined => {
	let cacheable = true;
	const identity = Json.serialize([ options, Object.keys(options), expressionIdentity(options.mangleProps), expressionIdentity(options.reserveProps) ], function (this: unknown, key: string, value: unknown) {
		const original: unknown = (this as Record<string, unknown>)[key];

		if (typeof original === 'function' || typeof original === 'symbol') { cacheable = false }

		if (original !== null && typeof original === 'object') {
			const prototype: unknown = Object.getPrototypeOf(original);
			const supportedExpression = original instanceof RegExp && (original === options.mangleProps || original === options.reserveProps);

			// If the object is not a plain object, not an array, and not a supported RegExp, or has a custom toJSON method, it is not cacheable.
			if ((!Array.isArray(original) && prototype !== Object.prototype && prototype !== null && !supportedExpression) || typeof Reflect.get(original, 'toJSON') === 'function') {
				cacheable = false;
			}
		}

		return value;
	});

	return cacheable ? identity : undefined;
};

/** Synchronously transforms the given code using esbuild with the specified options.
 * @param code The code to transform.
 * @param filePath The file path of the code.
 * @param extendOptions Optional transform options to extend the default configuration.
 * @returns The transformed result.
 */
export const transformSync = (code: string, filePath: string, extendOptions?: CachedTransformOptions): Transformed => {
	const { tsconfigHash, getTsconfigRaw, tsconfigSnapshot, ...esbuildExtendOptions } = extendOptions ?? {};
	const esbuildOptions: TransformOptions = { ...cacheConfig, format: 'esm', sourcefile: filePath, ...esbuildExtendOptions };
	const originalSourcefile = needsSourcefilePatch(esbuildOptions.sourcefile) ? patchSourcefileOption(esbuildOptions) : esbuildOptions.sourcefile;
	const snapshot = esbuildOptions.tsconfigRaw === undefined ? tsconfigSnapshot : undefined;

	if ((snapshot || getTsconfigRaw) && esbuildOptions.tsconfigRaw === undefined) {
		const tsconfigRaw = snapshot ? snapshot.raw : getTsconfigRaw!();

		if (tsconfigRaw !== undefined) { esbuildOptions.tsconfigRaw = tsconfigRaw }
	}

	const customOptions = Object.keys(esbuildExtendOptions).some(isCustomOption) || (!snapshot && esbuildOptions.tsconfigRaw !== undefined);
	const optionsIdentity = customOptions ? getCustomOptionsIdentity(esbuildOptions) : defaultOptionsIdentity ??= Json.serialize({ ...cacheConfig, format: 'esm' });
	const compilerIdentity = snapshot && !customOptions ? snapshot.identity ??= Json.serialize([optionsIdentity, tsconfigHash ?? '', snapshot.serialized, getEsbuildVersionSalt()]) : Json.serialize([optionsIdentity, tsconfigHash ?? '', snapshot?.serialized ?? Json.serialize(esbuildOptions.tsconfigRaw) ?? '', getEsbuildVersionSalt()]);
	const identity = `[${Json.serialize(code)},${Json.serialize({ filePath, sourcefile: esbuildOptions.sourcefile, originalSourcefile: originalSourcefile === esbuildOptions.sourcefile ? undefined : originalSourcefile })},${compilerIdentity}]`;
	const hash = `v3-${bucket(code)}-${bucket(filePath)}`;
	const cached = optionsIdentity === undefined ? undefined : cache.get(hash, identity);

	if (cached?.code !== undefined) { return cached }

	let result;
	try { result = getEsbuildModuleSync().transformSync(code, esbuildOptions) } catch (error) {
		if (isTransformFailure(error)) {
			error.name = 'TransformError';
			delete error.errors;
			delete error.warnings;
		}

		throw error;
	}

	const output = Boolean(esbuildOptions.sourcemap) || originalSourcefile !== esbuildOptions.sourcefile ? patchTransformResult(result, esbuildOptions.sourcefile, originalSourcefile) : { code: result.code };
	const transformed = { ...output, identity };

	if (optionsIdentity !== undefined) { cache.set(hash, transformed) }

	return transformed;
};
