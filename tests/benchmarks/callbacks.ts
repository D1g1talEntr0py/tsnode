import { Socket } from 'node:net';
import { bench, group, run, summary } from 'mitata';
import { createIpcSender } from '../../src/utils/ipc/client';
import { transformSync } from '../../src/utils/transform/index';
import { createPathsMatcher } from '../../src/utils/tsconfig-parser/paths-matcher/index';
import { resolveExports } from '../../src/utils/tsconfig-parser/utils/resolve-exports';

const sender = createIpcSender();
const socket = new Socket();
socket.ref = () => socket;
socket.unref = () => socket;
const completions: Array<(error?: Error | null) => void> = [];
socket.write = (
	_chunk: Uint8Array | string,
	encodingOrCallback?: BufferEncoding | ((error?: Error | null) => void),
	callback?: (error?: Error | null) => void,
) => {
	const completion = typeof encodingOrCallback === 'function' ? encodingOrCallback : callback;
	if (completion) { completions.push(completion) }
	return true;
};
sender.connect(socket);

const dependency = { type: 'dependency', path: '/bench/module.ts' };
const tsconfig = {
	path: '/bench/tsconfig.json',
	config: {
		compilerOptions: {
			paths: Object.fromEntries(Array.from({ length: 100 }, (_, index) => [
				`alias-${index}`, [ `./src/module-${index}*`, `./fallback/module-${index}*` ],
			])),
		},
	},
};
const exportsMap = { './feature': './dist/features/feature.js' };
const source = 'enum Value { current = 1 } export const value = Value.current;';
transformSync(source, '/bench/callbacks.ts');
transformSync(source, '/bench/callbacks-custom.ts', { minify: true });
let sink: unknown;

group('Callback allocation workloads', () => {
	summary(() => {
		bench('IPC send + complete 128 frames', () => {
			for (let index = 0; index < 128; index += 1) { sender.send(dependency) }
			for (const complete of completions) { complete() }
			completions.length = 0;
		});
		bench('initialize 100 exact path aliases', () => {
			sink = createPathsMatcher(tsconfig, { typeScriptVersion: 7 });
		});
		bench('resolve package exports', () => {
			sink = resolveExports(exportsMap, 'feature', []);
		});
		bench('warm default transform', () => {
			sink = transformSync(source, '/bench/callbacks.ts');
		});
		bench('warm custom transform', () => {
			sink = transformSync(source, '/bench/callbacks-custom.ts', { minify: true });
		});
	});
});

try {
	await run({ format: 'mitata', filter: /.*/ });
	if (!sink) { throw new Error('Callback benchmarks did not produce a result') }
} finally {
	sender.disconnect();
}
