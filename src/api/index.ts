import { register, registerScoped } from './register';
import { resolve } from 'node:path';
import { Json } from '../utils/json';
import { getTsconfigCacheKey } from '../utils/tsconfig';
import type { ModuleNamespace, ModuleImport, TsImportOptions, NamespacedUnregister } from '../types';

type ImportScope = { key: string; handle: NamespacedUnregister; pending: number; successful: boolean };

let nextImportNamespace = 0;
let nextOptionIdentity = 0;
const optionIdentities = new WeakMap<object, number>();
const scopeCacheLimit = 64;
const importScopes = new Map<string, ImportScope>();
const retainedScopes = new Map<string, ImportScope>();

/** Find the import scope associated with the given key.
 * @param key The key identifying the import scope
 * @returns The import scope if found, otherwise undefined
 */
const findImportScope = (key: string) => importScopes.get(key) ?? retainedScopes.get(key);

/** Get the unique identity number for the given import option object.
 * @param option The import option object for which to get the identity
 * @returns The unique identity number for the given import option object
 */
const getOptionIdentity = (option: object | undefined) => {
	if (!option) { return 0 }

	let identity = optionIdentities.get(option);

	if (identity === undefined) {
		identity = nextOptionIdentity += 1;
		optionIdentities.set(option, identity);
	}

	return identity;
};

/** Finish the import scope by updating its status and cleaning up if necessary.
 * @param scope The import scope being finished
 * @param successful Whether the import was successful
 */
const finishImport = (scope: ImportScope, successful: boolean) => {
	scope.pending -= 1;
	scope.successful ||= successful;

	if (successful) { retainedScopes.set(scope.key, scope) }

	if (scope.pending === 0 && !scope.successful) {
		if (importScopes.get(scope.key) === scope) { importScopes.delete(scope.key) }
		scope.handle.unregister();
	}

	if (importScopes.size <= scopeCacheLimit) { return }

	for (const [ cachedKey, { pending } ] of importScopes) {
		if (importScopes.size <= scopeCacheLimit) { break }
		if (pending === 0) { importScopes.delete(cachedKey) }
	}
};

export { register };

/** Import a module using the specified options.
 * @param specifier The module specifier to import
 * @param options The import options, including the parent URL and other settings
 * @returns A promise resolving to the imported module
 */
export const tsImport: ModuleImport = <TModule extends object = ModuleNamespace>(specifier: string, options: string | TsImportOptions) => {
	if (!options || (typeof options === 'object' && !options.parentURL)) {
		throw new Error('The current file path (import.meta.url) must be provided in the second argument of tsImport()');
	}

	if (typeof options === 'string') { options = { parentURL: options } }

	const tsconfigOption = options.tsconfig ?? process.env['TSNODE_TSCONFIG_PATH'];
	const tsconfig = tsconfigOption === false ? false : resolve(tsconfigOption ?? 'tsconfig.json');
	const key = Json.serialize([tsconfig === false ? false : getTsconfigCacheKey(tsconfig), getOptionIdentity(options.onImport), getOptionIdentity(options.virtualSources)]);
	let scope = findImportScope(key);

	if (scope) {
		importScopes.delete(key);
		importScopes.set(key, scope);
	} else {
		scope = { key, handle: registerScoped({ ...options, tsconfig, namespace: `tsImport-${nextImportNamespace += 1}` }), pending: 0, successful: false };
		importScopes.set(key, scope);
	}

	scope.pending += 1;
	const currentScope = scope;
	const errorHandler = (error: unknown) => {
		finishImport(currentScope, false);
		throw error;
	};

	try {
		return scope.handle.import<TModule>(specifier, options.parentURL).then((module) => {
			finishImport(currentScope, true);
			return module;
		}, errorHandler);
	} catch (error) {
		return errorHandler(error);
	}
};

export type { ModuleNamespace, NamespacedUnregister, OnImport, Register, RegisterHandle, RegisterOptions, ScopedImport, ModuleImport, TsImportOptions, Unregister } from '../types';
