import { loadTsconfig } from '../utils/tsconfig';
import type { HookData, TypeScriptConfiguration, RegisterOptions } from '../types';

/** Ensures that the TypeScript configuration has been parsed.
 * If the configuration has not been loaded yet, it will be loaded and parsed.
 * @param data The hook data containing the TypeScript configuration.
 * @returns The parsed TypeScript configuration or undefined if not available.
 */
export const ensureParsedTsconfig = (data: HookData): TypeScriptConfiguration | undefined => {
	if (data.tsconfig === false) {
		data.hasLoadedTsconfig = true;
		return undefined;
	}

	if (!data.hasLoadedTsconfig) {
		data.hasLoadedTsconfig = true;
		data.parsedTsconfig = loadTsconfig(data.tsconfig ?? process.env['TSNODE_TSCONFIG_PATH']);
	}

	return data.parsedTsconfig;
};

/** Creates a new hook data object with the specified options.
 * @param options The register options to initialize the hook data with.
 * @returns The newly created hook data object.
 */
export const createData = (options?: RegisterOptions): HookData =>
	({ active: true, hasLoadedTsconfig: false, namespace: options?.namespace, onImport: options?.onImport, parsedTsconfig: undefined, virtualSources: options?.virtualSources, tsconfig: options?.tsconfig });
