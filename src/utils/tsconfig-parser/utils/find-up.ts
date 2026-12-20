import { exists } from './fs-cached';
import { posix, dirname } from 'node:path';
import type { Cache } from '../types';

/** Recursively searches for a file with the given name starting from the specified path and moving up the directory tree.
 * @param searchPath The starting path to search from.
 * @param fileName The name of the file to search for.
 * @param cache Optional cache to use for file existence checks.
 * @returns The path to the found file, or undefined if not found.
 */
export const findUp = (searchPath: string, fileName: string, cache?: Cache) => {
	while (true) {
		const configPath = posix.join(searchPath, fileName);

		if (exists(cache, configPath)) { return configPath }

		const parentPath = dirname(searchPath);

		if (parentPath === searchPath) { return }

		searchPath = parentPath;
	}
};
