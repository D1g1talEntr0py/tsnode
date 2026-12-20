import { statSync, readFileSync, realpathSync, type Stats } from 'node:fs';
import type { Cache } from '../types';

/** Caches the result of a computation based on the provided cache and cache key.
 * @template Result The type of the result to cache.
 * @param cache The cache to use for storing the result.
 * @param cacheKey The key to use for caching the result.
 * @param compute The computation function to execute if the result is not cached.
 * @returns The cached or computed result.
 */
const cached = <Result>(cache: Cache | undefined, cacheKey: string, compute: () => Result): Result => {
	if (cache?.has(cacheKey)) { return cache.get(cacheKey) as Result }

	const result = compute();
	cache?.set(cacheKey, result);

	return result;
};

/** Caches the result of statSync for the given path.
 * @param cache The cache to use for storing the result.
 * @param path The path to stat.
 * @returns The Stats object if the path exists, otherwise undefined.
 */
export const stat = (cache: Cache | undefined, path: string): Stats | undefined => cached(cache, `statSync:${path}`, () => {
	// Match `existsSync`, which never throws (e.g. EACCES, invalid path)
	try { return statSync(path, { throwIfNoEntry: false }) } catch { return undefined }
});

/** Caches the result of checking if a path exists.
 * @param cache The cache to use for storing the result.
 * @param path The path to check for existence.
 * @returns True if the path exists, otherwise false.
 */
export const exists = (cache: Cache | undefined, path: string) => stat(cache, path) !== undefined;

/** Caches the result of reading a file.
 * @param cache The cache to use for storing the result.
 * @param path The path to the file to read.
 * @param encoding The encoding to use when reading the file.
 * @returns The contents of the file as a string.
 */
export const readFile = (cache: Cache | undefined, path: string, encoding: BufferEncoding) => cached(cache, `readFileSync:${path}:${encoding}`, () => readFileSync(path, encoding));

/** Caches the result of resolving the real path of a file.
 * @param cache The cache to use for storing the result.
 * @param path The path to resolve.
 * @returns The resolved real path as a string.
 */
export const realpath = (cache: Cache | undefined, path: string): string => {
	const resolvedPath: unknown = cached(cache, `realpathSync:${path}`, () => realpathSync(path));

	if (typeof resolvedPath !== 'string') { throw new TypeError(`Unexpected resolved path type for ${String(resolvedPath)} in ${path}`) }

	return resolvedPath;
};
