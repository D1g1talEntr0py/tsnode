import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';

test('CLI signal relay preserves acknowledgement ordering, 30ms waits, and waiter cleanup', () => {
	// Exercise the source CLI in isolation; replace only its child/socket boundary
	// and the clock, without exporting private relay helpers or sending OS signals.
	const result = spawnSync(process.execPath, [
		'--import', new URL('./utils/source-resolve-hook.ts', import.meta.url).href,
		'--input-type=module', '--eval', `
			import assert from 'node:assert/strict';
			import { EventEmitter } from 'node:events';
			import { registerHooks } from 'node:module';
			import { constants } from 'node:os';
			const cliURL = ${JSON.stringify(new URL('../src/cli.ts', import.meta.url).href)};
			const child = new EventEmitter();
			const socket = new EventEmitter();
			const kills = [];
			const exits = [];
			child.kill = signal => { kills.push(signal); return true; };
			globalThis.cliSignalTest = { child, socket };
			const hook = registerHooks({
				resolve(specifier, context, nextResolve) {
					if (context.parentURL === cliURL) {
						const code = specifier === './run'
							? 'export const run = () => globalThis.cliSignalTest.child;'
							: specifier === './utils/ipc/server'
								? 'export const createIpcServer = async () => globalThis.cliSignalTest.socket;'
								: undefined;
						if (code) {
							return { url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true };
						}
					}
					return nextResolve(specifier, context);
				},
			});
			const handlers = new Map();
			const originalOn = process.on;
			process.on = function(event, handler) {
				if (event === 'SIGINT' || event === 'SIGTERM') {
					handlers.set(event, handler);
					return this;
				}
				return originalOn.call(this, event, handler);
			};
			process.argv = [process.execPath, cliURL];
			await import(cliURL);
			process.on = originalOn;
			hook.deregister();
			const originalExit = process.exit;
			process.exit = code => { exits.push(code); };
			const originalSetTimeout = globalThis.setTimeout;
			let now = 0;
			const timers = [];
			globalThis.setTimeout = (callback, delay) => {
				assert.equal(delay, 30);
				timers.push({ callback, deadline: now + delay });
				return timers.length;
			};
			const flush = async () => {
				for (let index = 0; index < 4; index += 1) { await Promise.resolve(); }
			};
			const advance = async duration => {
				now += duration;
				for (const timer of timers.splice(0)) {
					if (timer.deadline <= now) { timer.callback(); }
					else { timers.push(timer); }
				}
				await flush();
			};
			const signal = name => handlers.get(name)(name);
			const acknowledge = name => socket.emit('data', { type: 'signal', signal: name });
			try {
				// A synchronous acknowledgement must find the waiter already installed.
				signal('SIGINT');
				acknowledge('SIGINT');
				await flush();
				assert.deepEqual(kills, []);
				await advance(30);
				assert.deepEqual(kills, []);

				signal('SIGINT');
				await advance(29);
				assert.deepEqual(kills, []);
				await advance(1);
				assert.deepEqual(kills, ['SIGINT']);
				acknowledge('SIGINT');
				await flush();
				await advance(30);
				assert.deepEqual(kills, ['SIGINT']);

				// A late acknowledgement must not satisfy the next signal's wait.
				acknowledge('SIGTERM');
				signal('SIGTERM');
				socket.emit('data', { type: 'signal', signal: 'not-a-signal' });
				await advance(30);
				assert.deepEqual(kills, ['SIGINT', 'SIGTERM']);
				await advance(29);
				assert.deepEqual(kills, ['SIGINT', 'SIGTERM']);
				await advance(1);
				assert.deepEqual(kills, ['SIGINT', 'SIGTERM', constants.signals.SIGKILL]);
				child.emit('exit');
				assert.deepEqual(exits, [128 + constants.signals.SIGTERM]);
			} finally {
				globalThis.setTimeout = originalSetTimeout;
				process.exit = originalExit;
			}
		`,
	], {
		encoding: 'utf-8',
		env: {
			...process.env,
			NODE_DISABLE_COMPILE_CACHE: '1',
			TSNODE_DISABLE_IN_PROCESS: '1',
			TSNODE_DISABLE_SIGNAL_RELAY: '0',
			TSNODE_FORCE_SIGNAL_RELAY: '1',
		},
	});
	expect(result.status, result.stderr).toBe(0);
});
