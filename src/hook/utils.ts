import { Json } from '../utils/json';
import { tsExtensions } from '../utils/path-utils';
import type { ModuleRequest } from '../types';

type TsExtension = typeof tsExtensions[number];

// .tsx/.jsx are excluded because Node's type stripping doesn't support JSX
const typescriptFilePattern = /\.ts($|\?)/;
const moduleExtensions = new Set<TsExtension>(tsExtensions);
export const namespaceQuery = 'tsnode-namespace=';

/** Checks if a file URL can be natively type-stripped by Node.
 * @param url The file URL to check.
 * @returns True if the file URL can be natively type-stripped by Node, otherwise false.
 */
export const canTryNativeTypeStripping = (url: string) => isNativeFileUrl(url);

/** Node refuses to strip types inside node_modules
 * (ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING), so dependencies always go through esbuild
 * @param url The file URL to check.
 * @returns True if the file URL is a TypeScript file outside node_modules, otherwise false.
 */
export const isNativeFileUrl = (url: string) => (typescriptFilePattern.test(url) && !url.includes('/node_modules/'));

/** ESM-only: every TypeScript file is treated as a module, so format detection never needs to walk package.json files.
 * Extension is extracted with string scans instead of constructing a URL since this runs for every resolved file path.
 * @param fileUrl The file URL to check.
 * @returns 'module' if the file URL has a known module extension, otherwise undefined.
 */
export const getFormatFromFileUrl = (fileUrl: string) => {
	// Find end of pathname (before query/hash)
	let end = fileUrl.indexOf('?');
	const hashIndex = fileUrl.indexOf('#');

	if (end === -1 || (hashIndex !== -1 && hashIndex < end)) { end = hashIndex }
	if (end === -1) { end = fileUrl.length }

	const dotIndex = fileUrl.lastIndexOf('.', end - 1);

	// .js and unknown extensions: leave format undefined so Node detects it
	return dotIndex > fileUrl.lastIndexOf('/', end - 1) && moduleExtensions.has(fileUrl.slice(dotIndex, end) as TsExtension) ? 'module' : undefined;
};

/** Gets the namespace from a file URL.
 * @param url The file URL to check.
 * @returns The namespace if present, otherwise undefined.
 */
export const getNamespace = (url: string) => {
	const queryIndex = url.indexOf('?');
	const hashIndex = url.indexOf('#');

	return queryIndex === -1 || (hashIndex !== -1 && hashIndex < queryIndex) ? undefined : new URLSearchParams(url.slice(queryIndex + 1, hashIndex === -1 ? undefined : hashIndex)).get('tsnode-namespace') ?? undefined;
};

/** Gets the module request from a tsnode:// specifier.
 * @param specifier The tsnode:// specifier to check.
 * @returns The module request if present and valid, otherwise undefined.
 */
export const getModuleRequest = (specifier: string): ModuleRequest | undefined => {
	if (!specifier.startsWith('tsnode://')) { return }

	try {
		const request: unknown = Json.parse(specifier.slice('tsnode://'.length));
		if (request !== null && typeof request === 'object' && 'namespace' in request && typeof request.namespace === 'string' && 'specifier' in request && typeof request.specifier === 'string' && 'parentURL' in request && typeof request.parentURL === 'string') {
			return request as ModuleRequest;
		}
	} catch { /* ignore */ }

	return undefined;
};