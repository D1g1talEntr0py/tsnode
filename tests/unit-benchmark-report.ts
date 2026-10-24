import { expect, test, vi } from 'vitest';
import type { Scenario } from './benchmarks/utils/scenarios';

test.each([false, true])('benchmark report preserves encounter order (scale=%s)', async (scale) => {
	const originalArgv = process.argv;
	const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
	const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
	const runOnce = vi.fn(async () => ({
		wallMs: 20,
		maxRssKb: 1,
		loadMs: 2,
		evalMs: 3,
	}));
	const scenarios: Scenario[] = ['first', 'second'].map(name => ({
		name,
		description: `${name} scenario`,
		build: () => ({ 'main.js': '' }),
		entry: 'main.js',
		runner: 'tsx',
		default: true,
	}));

	// Exercise the CLI's private renderer without running timed child processes.
	vi.doMock('./benchmarks/utils/scenarios', () => ({ scenarios }));
	vi.doMock('./benchmarks/utils/run', () => ({ runOnce }));
	vi.doMock('./benchmarks/utils/resolve-tsx', () => ({
		resolveComparison: async (name: string) => ({ name, cliPath: '/unused/cli.js' }),
	}));
	process.argv = [
		...originalArgv.slice(0, 2),
		'second', 'first', '--compare', 'zeta', '--compare', 'alpha', '--runs', '1',
		...(scale ? ['--scale'] : []),
	];

	try {
		vi.resetModules();
		await import('./benchmarks/index');

		const lines = stdout.mock.calls.map(([line]) => String(line));
		expect(lines.filter(line => line.startsWith('\n## '))).toEqual([
			'\n## second — second scenario\n',
			'\n## first — first scenario\n',
		]);
		const implementationLines = lines.filter(line => /^ {2}(local|zeta|alpha)\s/.test(line));
		expect(implementationLines.map(line => line.trim().split(/\s/)[0])).toEqual([
			'local', 'zeta', 'alpha',
			'local', 'zeta', 'alpha',
		]);
		if (scale) {
			for (const line of implementationLines) {
				expect(line).toContain('[10→20ms 100→20ms 300→20ms 1000→20ms]');
			}
		}
		// Each cell still gets one warmup followed by its one requested sample.
		expect(runOnce).toHaveBeenCalledTimes(2 * 3 * (scale ? 4 : 1) * 2);
	} finally {
		process.argv = originalArgv;
		stdout.mockRestore();
		stderr.mockRestore();
		vi.doUnmock('./benchmarks/utils/scenarios');
		vi.doUnmock('./benchmarks/utils/run');
		vi.doUnmock('./benchmarks/utils/resolve-tsx');
		vi.resetModules();
	}
});
