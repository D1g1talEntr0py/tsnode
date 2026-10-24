import { Json } from './json';
import { EvictingCache } from 'evicting-cache';
import { dirname, isAbsolute, resolve } from 'node:path';
import { createPathsMatcher, parseTsconfig, type PathsMatcher } from './tsconfig-parser';
import type { TypeScriptConfiguration } from '../types';

const identitySourceLimit = 64;
const tsconfigCache = new EvictingCache<string, { identity: string; configuration: TypeScriptConfiguration }>(64);
const configIdentities = new WeakMap<TypeScriptConfiguration, string>();
const pathMatchers = new WeakMap<TypeScriptConfiguration, PathsMatcher | null>();

/**
 * Resolves the paths for a given TypeScript configuration and module specifier.
 * @param configuration The TypeScript configuration object.
 * @param specifier The module specifier to resolve.
 * @returns An array of resolved paths.
 */
export const resolveTsconfigPaths = (configuration: TypeScriptConfiguration, specifier: string) => {
	return pathMatchers.get(configuration)?.(specifier) ?? [];
};

/**
 * Generates a cache key for the TypeScript configuration.
 * @param configPath The path to the tsconfig file.
 * @param configuration The TypeScript configuration object.
 * @returns A string representing the cache key.
 */
export const getTsconfigCacheKey = (configPath = 'tsconfig.json', configuration = loadTsconfig(configPath)) => {
	return configuration ? configIdentities.get(configuration) ?? Json.serialize(configuration) : `${resolve(configPath)}\0missing`;
};

/**
 * Loads the TypeScript configuration from the specified path.
 * @param configPath The path to the tsconfig file.
 * @returns The TypeScript configuration object or undefined if loading fails.
 */
export const loadTsconfig = (configPath = 'tsconfig.json'): TypeScriptConfiguration | undefined => {
	const resolvedConfigPath = resolve(configPath);
	const fileCache = new Map<string, string>();

	try {
		const compilerOptions = parseTsconfig(resolvedConfigPath, { cache: fileCache }).compilerOptions ?? {};

		const sources: [string, string][] = [];
		for (const [ key, source ] of fileCache) {
			if (key.startsWith('readFileSync:')) { sources.push([ key, source ]) }
		}

		if (sources.length > identitySourceLimit) { throw new Error('Invalid tsconfig') }

		const identity = Json.serialize(sources);
		const cached = tsconfigCache.get(resolvedConfigPath);

		if (cached?.identity === identity) { return cached.configuration }

		const paths: Record<string, string[]> = {};
		for (const [ alias, targets ] of Object.entries(compilerOptions.paths ?? {})) {
			for (const target of targets) {
				(paths[alias] ??= []).push(isAbsolute(target) || target.startsWith('.') ? target : `./${target}`);
			}
		}

		const configuration = { compilerOptions: { ...compilerOptions, allowJs: compilerOptions.allowJs ?? false, paths } };

		if (compilerOptions.baseUrl !== undefined) {
			configuration.compilerOptions.baseUrl = resolve(dirname(resolvedConfigPath), compilerOptions.baseUrl);
		}

		configIdentities.set(configuration, identity);
		pathMatchers.set(configuration, createPathsMatcher({ path: resolvedConfigPath, config: configuration }));

		tsconfigCache.put(resolvedConfigPath, { identity, configuration });

		return configuration;
	} catch {
		tsconfigCache.delete(resolvedConfigPath);

		return undefined;
	}
};
