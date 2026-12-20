// Ported from https://github.com/privatenumber/resolve-pkg-maps (v1.0.0, commit 6d78804)
// MIT License, Copyright (c) Hiroki Osame <hiroki.osame@gmail.com>

type PathConditionsMap = { [condition: string]: PathConditions | null };
type PathOrMap = string | PathConditionsMap;

export type PathConditions = PathOrMap | PathOrMap[];

const ERR_INVALID_PACKAGE_CONFIG = 'ERR_INVALID_PACKAGE_CONFIG';
const ERR_INVALID_PACKAGE_TARGET = 'ERR_INVALID_PACKAGE_TARGET';
const ERR_PACKAGE_PATH_NOT_EXPORTED = 'ERR_PACKAGE_PATH_NOT_EXPORTED';

const STAR = '*';
const isInteger = /^\d+$/;
const disallowedPathSegments = /^(?:\.{1,2}|node_modules)$/i;
const pathSeparator = /\/|\\/;
const hasProtocolPattern = /^\w+:/;

/** Checks if a path segment is disallowed (e.g., `..`, `.`, or `node_modules`).
 * @param segment The path segment to check.
 * @returns `true` if the segment is disallowed, `false` otherwise.
 */
const isDisallowedPathSegment = (segment: string) => disallowedPathSegments.test(segment);

const createError = (code: string, message: string): Error & { code: string } => Object.assign(new Error(`[${code}]: ${message}`), { code });

const isConditionalObject = (exportsMap: PathConditionsMap) => {
	let isFirstKeyConditional: boolean | undefined;

	for (const key of Object.keys(exportsMap)) {
		const isKeyConditionalSugar = key === '' || key[0] !== '.';

		if (isFirstKeyConditional === undefined) {
			isFirstKeyConditional = isKeyConditionalSugar;
		} else if (isFirstKeyConditional !== isKeyConditionalSugar) {
			throw createError(ERR_INVALID_PACKAGE_CONFIG, '"exports" cannot contain some keys starting with "." and some not');
		}
	}

	return isFirstKeyConditional;
};

/** Checks if keyA has higher specificity than keyB.
 * @param keyA The first key to compare.
 * @param keyB The second key to compare.
 * @returns `true` if keyA has higher specificity, `false` otherwise.
 */
const hasHigherSpecificity = (keyA: string, keyB: string) => {
	const starIndexA = keyA.indexOf(STAR);
	const starIndexB = keyB.indexOf(STAR);

	return starIndexA === starIndexB ? keyB.length > keyA.length : starIndexB > starIndexA;
};

/** Finds the matching path for a given request within the path conditions.
 * @param pathConditions The path conditions map to search within.
 * @param request The requested subpath to match.
 * @returns A tuple containing the matching path and the star match, if any.
 */
const findMatchingPath = (pathConditions: PathConditionsMap, request: string): [ string | undefined, string | undefined ] => {
	if (!request.includes(STAR) && Object.hasOwn(pathConditions, request)) { return [ request, undefined ] }

	let pathMatch: string | undefined;
	let starMatch: string | undefined;

	for (const exportPath of Object.keys(pathConditions)) {
		if (!exportPath.includes(STAR)) { continue }

		const [ prefix = '', suffix = '', remaining ] = exportPath.split(STAR);

		if (remaining === undefined && request.startsWith(prefix) && request.endsWith(suffix)) {
			const currentStarMatch = request.slice(prefix.length, -suffix.length || undefined);

			if (currentStarMatch && (!pathMatch || hasHigherSpecificity(pathMatch, exportPath))) {
				pathMatch = exportPath;
				starMatch = currentStarMatch;
			}
		}
	}

	return [ pathMatch, starMatch ];
};

/** Resolves the conditions for a given path within the package's "exports" field.
 * `undefined` is passed when there is no path match; `null` is a valid (blocking) exports target.
 * @param pathConditions The path conditions to resolve.
 * @param conditions The conditions to match against.
 * @param asterisk The star match, if any.
 * @returns An array of resolved paths based on the conditions and star match.
 */
const resolveConditions = (pathConditions: PathConditions | null | undefined, conditions: readonly string[], asterisk?: string): string[] => {
	if (pathConditions === null || pathConditions === undefined) { return [] }

	if (typeof pathConditions === 'string') {
		const [ firstSegment, ...pathSegments ] = pathConditions.split(pathSeparator);

		if (firstSegment === '..' || pathSegments.some(isDisallowedPathSegment)) {
			throw createError(ERR_INVALID_PACKAGE_TARGET, `Invalid "exports" target "${pathConditions}" defined in the package config`);
		}

		return [ asterisk ? pathConditions.replaceAll(STAR, asterisk) : pathConditions ];
	}

	if (Array.isArray(pathConditions)) {
		return pathConditions.flatMap((pathCondition) => resolveConditions(pathCondition, conditions, asterisk));
	}

	if (typeof pathConditions === 'object') {
		for (const condition of Object.keys(pathConditions)) {
			if (isInteger.test(condition)) { throw createError(ERR_INVALID_PACKAGE_CONFIG, 'Cannot contain numeric property keys') }

			if (condition === 'default' || conditions.includes(condition)) {
				return resolveConditions(pathConditions[condition], conditions, asterisk);
			}
		}

		return [];
	}

	throw createError(ERR_INVALID_PACKAGE_TARGET, `Invalid "exports" target "${String(pathConditions)}"`);
};

/** Resolves the appropriate export paths for a given request and conditions based on the package's "exports" field.
 * @see https://github.com/nodejs/node/blob/v24.11.1/lib/internal/modules/esm/resolve.js#L587
 * @param exports The "exports" field from the package configuration
 * @param request The requested subpath to resolve
 * @param conditions The conditions to match against the exports field
 * @returns An array of resolved export paths
 */
export const resolveExports = (exports: PathConditions, request: string, conditions: readonly string[]): string[] => {
	if (!exports) { throw new Error('"exports" is required') }

	request = request === '' ? '.' : `./${request}`;

	if (typeof exports === 'string' || Array.isArray(exports) || (typeof exports === 'object' && isConditionalObject(exports))) {
		exports = { '.': exports };
	}

	const [ pathMatch, starMatch ] = findMatchingPath(exports, request);

	const resolved = resolveConditions(pathMatch === undefined ? undefined : exports[pathMatch], conditions, starMatch);

	if (resolved.length === 0) {
		throw createError(ERR_PACKAGE_PATH_NOT_EXPORTED, request === '.' ? 'No "exports" main defined' : `Package subpath '${request}' is not defined by "exports"`);
	}

	for (const resolvedPath of resolved) {
		if (!resolvedPath.startsWith('./') && !hasProtocolPattern.test(resolvedPath)) {
			throw createError(ERR_INVALID_PACKAGE_TARGET, `Invalid "exports" target "${resolvedPath}" defined in the package config`);
		}
	}

	return resolved;
};
