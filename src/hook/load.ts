import { fileURLToPath } from 'node:url';
import { Json } from '../utils/json';
import { parent } from '../utils/ipc/client';
import { ensureParsedTsconfig } from './initialize';
import { getTsconfigCacheKey } from '../utils/tsconfig';
import { encoding } from '../utils/constants';
import { logEsm as log, debugEnabled } from '../utils/debug';
import { transformSync, stripTypes } from '../utils/transform';
import { isJsonPattern, tsExtensionsPattern, fileUrlPrefix } from '../utils/path-utils';
import { getNamespace, namespaceQuery, canTryNativeTypeStripping } from './utils';
import type { CachedTransformOptions, HookData, Transformed } from '../types';
import type { LoadHookContext, LoadHookSync, ModuleSource } from 'node:module';

const textDecoder = new TextDecoder();
const base64Encoding = 'base64';
const nonErasableSyntaxPattern = /(?:^|[^\w$])(?:enum|namespace)\s+[\w$]/m;
const parameterPropertyPattern = /[(,]\s*(?:public|private|protected|readonly|override)\s+[\w$]/;
const decoratorTokens = /\/\*[\s\S]*?\*\/|\/\/[^\r\n\u2028\u2029]*|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|[/'"`@]/g;
const inlineSourceMapPrefix = `\n//# sourceMappingURL=data:application/json;${base64Encoding},`;

/** Converts the transformed code and source map into a module source string.
 * If a source map is provided, it is appended as an inline source map.
 * @param param0 The transformed code and optional source map.
 * @returns The module source string.
 */
const toModuleSource = ({ code, map }: Transformed) => map ? code + inlineSourceMapPrefix + Buffer.from(Json.serialize(map), encoding).toString(base64Encoding) : code;

/** Checks if the module format indicates TypeScript.
 * @param format The module format string.
 * @returns True if the format is 'module-typescript' or 'typescript', false otherwise.
 */
const isModuleTypeScriptFormat = (format: string | null | undefined) => format === 'module-typescript' || format === 'typescript';

/** Retrieves the raw TypeScript configuration from the hook data.
 * @param hookData The hook data containing the TypeScript configuration.
 * @returns The parsed TypeScript configuration or undefined if not available.
 */
const getTsconfigRaw = (hookData: HookData) => ensureParsedTsconfig(hookData);

/** Retrieves the cache key for the TypeScript configuration.
 * @param hookData The hook data containing the TypeScript configuration.
 * @returns The cache key string or undefined if the configuration is not available.
 */
const getTsconfigHash = (hookData: HookData) => {
	if (hookData.tsconfig === false) { return undefined }

	const parsed = getTsconfigRaw(hookData);

	return parsed ? getTsconfigCacheKey(hookData.tsconfig ?? process.env['TSNODE_TSCONFIG_PATH'], parsed) : 'missing-tsconfig';
};

/** Retrieves the file path from a URL, converting file URLs to local paths.
 * @param url The URL of the module.
 * @returns The local file path corresponding to the URL.
 */
const getFilePath = (url: string) => url.startsWith(fileUrlPrefix) ? fileURLToPath(url) : url;

/** Decodes the source code from an ArrayBuffer or TypedArray to a string.
 * nextLoad() can return ArrayBuffer/TypedArray source; Node decodes text formats after the hook chain, but tsnode transforms before returning.
 * @see https://github.com/nodejs/node/pull/55698
 * @see https://github.com/nodejs/node/blob/v26.0.0/lib/internal/modules/customization_hooks.js#L374-L390
 * @param source The source code to decode.
 * @returns The decoded source code as a string.
 */
const decodeSource = (source: NonNullable<ModuleSource>) => typeof source === 'string' ? source : textDecoder.decode(source);

/** Checks if the code contains decorators.
 * @param code The source code to check for decorators.
 * @returns True if the code contains decorators, false otherwise.
 */
const hasDecorators = (code: string) => {
	const lastAt = code.lastIndexOf('@');
	if (lastAt === -1) { return false }

	// Skip comments and quoted strings. Leave ambiguous slashes and template substitutions to esbuild.
	decoratorTokens.lastIndex = 0;
	while (decoratorTokens.lastIndex <= lastAt) {
		const token = decoratorTokens.exec(code);
		if (!token || token[0].length === 1) { return true }
	}

	return false;
};

/** Checks if the code contains non-erasable syntax such as enums or namespaces.
 * @param code The source code to check for non-erasable syntax.
 * @returns True if the code contains non-erasable syntax, false otherwise.
 */
const hasNonErasableSyntax = (code: string) => (code.includes('enum') || code.includes('namespace')) && nonErasableSyntaxPattern.test(code);

/** Checks for decorators, parameter properties and class field assignment semantics.
 * @param code The source code to check.
 * @param hookData The hook data containing the TypeScript configuration.
 * @returns True if the code needs class field transformation, false otherwise.
 */
const needsClassTransform = (code: string, hookData: HookData) => code.includes('class') && (
	hasDecorators(code) || (code.includes('constructor') && parameterPropertyPattern.test(code))
	|| getTsconfigRaw(hookData)?.compilerOptions.useDefineForClassFields === false
);

/** Notifies the hook data of a module load.
 * @param hookData The hook data containing the onImport callback.
 * @param url The URL of the module being loaded.
 * @returns The cleaned URL after removing the namespace query if present.
 */
const notifyLoad = (hookData: HookData,	url: string) => {
	let cleanUrl = url;

	// URL parsing is only needed to strip the namespace query; skip it in the common case where no namespace is present
	if (url.includes(namespaceQuery)) {
		const parsedUrl = new URL(url);
		parsedUrl.searchParams.delete('tsnode-namespace');
		cleanUrl = parsedUrl.toString();
	}

	hookData.onImport?.(cleanUrl);

	return cleanUrl;
};

/** Prepares the import attributes for JSON modules, ensuring that the `type` attribute is set to `'json'` if applicable.
 * @param url The URL of the module being loaded.
 * @param context The context object provided by the loader.
 * @returns The modified context object with JSON attributes if applicable.
 */
const prepareJsonAttributes = (url: string, context: LoadHookContext) => {
	// Synchronous require() hooks receive undefined importAttributes despite the Node typings.
	if (isJsonPattern.test(url) && context.importAttributes?.type === undefined) {
		context.importAttributes = { ...context.importAttributes, type: 'json' };
	}

	return context;
};

/** Creates a synchronous load hook for the given hook data.
 * @param hookData The hook data containing the onImport callback and virtual sources.
 * @returns A synchronous load hook function.
 */
export const createLoadSync = (hookData: HookData): LoadHookSync => {
	let transformOptions: CachedTransformOptions;

	/**
	 * Get the current transform options.
	 * @returns The current transform options.
	 */
	const getTransformOptions = () => {
		if (!transformOptions) {
			const configuration = getTsconfigRaw(hookData);
			const serialized = Json.serialize(configuration) ?? '';
			transformOptions = { tsconfigHash: getTsconfigHash(hookData), tsconfigSnapshot: { raw: configuration ? serialized : undefined, serialized } };
		}

		return transformOptions;
	};

	const load: LoadHookSync = (url,	context, nextLoad) => {
		if (!hookData.active || (hookData.namespace !== getNamespace(url))) { return nextLoad(url, context) }

		let virtualSource = hookData.virtualSources?.get(url);
		if (virtualSource === undefined && hookData.virtualSources && hookData.namespace) {
			const sourceUrl = new URL(url);
			sourceUrl.searchParams.delete('tsnode-namespace');
			virtualSource = hookData.virtualSources.get(sourceUrl.href);
		}

		if (virtualSource !== undefined) { return { format: 'module', source: virtualSource, shortCircuit: true } }

		// Keep this outside the optional send call: inlining notifyLoad in `path` would skip local onImport callbacks whenever parent IPC is disabled.
		const loadedUrl = notifyLoad(hookData, url);
		parent.send?.({ type: 'dependency', path: loadedUrl });

		const loaded = nextLoad(url, prepareJsonAttributes(url, context));

		log(3, 'loaded by next loader', { url, loaded });

		// Internal modules (e.g. node:*)
		if (!loaded.source) { return loaded }

		const pathname = url.startsWith(fileUrlPrefix) && (url.includes('?') || url.includes('#')) ? new URL(url).pathname : url;
		const isTypeScriptModule = isModuleTypeScriptFormat(loaded.format) || tsExtensionsPattern.test(pathname);
		const shouldTransformJson = loaded.format === 'json' && context.conditions?.includes('import') === true;

		if (!shouldTransformJson && !isTypeScriptModule) { return loaded }

		const code = decodeSource(loaded.source);

		if (isTypeScriptModule && canTryNativeTypeStripping(pathname) && !hasNonErasableSyntax(code) && !needsClassTransform(code, hookData)) {
			const stripped = stripTypes(code);
			if (stripped) { return { format: 'module', source: stripped.code } }
		}

		// Support named imports in JSON modules
		return { format: 'module', source: toModuleSource(transformSync(code, getFilePath(url), getTransformOptions())) };
	};

	if (!debugEnabled) { return load }

	return (url, context, nextLoad) => {
		log(2, 'loadSync', { url, context });
		const result = load(url, context, nextLoad);
		log(1, 'loadedSync', { url, result });

		return result;
	};
};