import { pathToFileURL } from 'node:url';
import { Json } from '../utils/json';
import { fileUrlPrefix } from '../utils/path-utils';
import type { DynamicImport, ModuleNamespace, ScopedImport } from '../types';

// Keep this indirect so bundlers don't try to statically analyze tsnode:// imports.
const nativeEval = globalThis[('ev' + 'al') as 'eval'];

/** Dynamic import function that handles tsnode:// specifiers.
 * @param specifier The module specifier to import.
 * @returns A promise that resolves to the imported module.
 */
const dynamicImport = nativeEval('(specifier) => import(specifier);') as DynamicImport;

/** Creates a scoped import function for the given namespace.
 * @param namespace The namespace to scope the import to.
 * @returns A function that performs scoped imports.
 */
export const createScopedImport = (namespace: string): ScopedImport => <TModule extends object = ModuleNamespace>(specifier: string, parent: string) => {
	if (!parent) { throw new Error('The current file path (import.meta.url) must be provided in the second argument of tsImport()') }

	const parentURL = parent.startsWith(fileUrlPrefix) ? parent : pathToFileURL(parent).toString();

	return dynamicImport<TModule>(`tsnode://${Json.serialize({ specifier, parentURL, namespace })}`);
};