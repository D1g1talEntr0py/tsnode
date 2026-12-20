import { toPosixPath } from './to-posix-path';
import { isRelativePathPattern } from './constants';

/** Normalizes a relative file path to ensure it starts with `./` if it is not already relative.
 * @param filePath The file path to normalize.
 * @returns The normalized relative file path, starting with `./` if it was not already relative.
 */
export const normalizeRelativePath = (filePath: string) => {
	const normalizedPath = toPosixPath(filePath);

	return isRelativePathPattern.test(normalizedPath) ? normalizedPath : `./${normalizedPath}`;
};
