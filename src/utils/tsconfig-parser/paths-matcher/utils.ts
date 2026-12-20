import type { StarPattern } from './types';

const starPattern = /\*/g;

/** Asserts that the given pattern contains at most one star (*).
 * @param pattern The pattern to check for star count.
 * @param errorMessage The error message to throw if the pattern contains more than one star.
 */
export const assertStarCount = (pattern: string, errorMessage: string) => {
	const starCount = pattern.match(starPattern);

	if (starCount && starCount.length > 1) { throw new Error(errorMessage) }
};

/** Parses the given pattern into a StarPattern if it contains a star (*), otherwise returns the pattern as a string.
 * @param pattern The pattern to parse.
 * @returns A StarPattern if the pattern contains a star, otherwise the original pattern string.
 */
export const parsePattern = (pattern: string) => {
	if (pattern.includes('*')) {
		const [ prefix = '', suffix = '' ] = pattern.split('*');

		return { prefix, suffix };
	}

	return pattern;
};

/** Checks if the given candidate string matches the provided StarPattern.
 * @param param0 The StarPattern containing prefix and suffix.
 * @param candidate The string to check against the pattern.
 * @returns True if the candidate matches the pattern, otherwise false.
 */
export const isPatternMatch = ({ prefix, suffix }: StarPattern, candidate: string) => (candidate.startsWith(prefix) && candidate.endsWith(suffix));
