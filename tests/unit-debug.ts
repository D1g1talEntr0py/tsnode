import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';
import { formatDebugValue } from '../src/utils/debug';

test('formats Error instances with their message and stack', () => {
	const error = new Error('boom');
	const formatted = formatDebugValue(error);

	expect(formatted).toContain('Error');
	expect(formatted).toContain('boom');
	expect(formatted).toContain('stack');
});

test('formats bigint and circular values safely', () => {
	const circular: Record<string, unknown> = { a: 1 };
	circular['self'] = circular;

	expect(formatDebugValue(42n)).toBe('"42n"');
	expect(formatDebugValue(circular)).toContain('[Circular]');
});

test('formats genuine cross-realm errors with their non-enumerable details', () => {
	const error: Error = runInNewContext('new TypeError("cross-realm boom", { cause: "root cause" })');
	expect(error instanceof Error).toBe(false);
	expect(JSON.parse(formatDebugValue(error))).toEqual({
		name: 'TypeError',
		message: error.message,
		stack: error.stack,
		cause: 'root cause',
	});
});

test('does not format an Error prototype spoof as a genuine error', () => {
	const spoof: Error = Object.create(Error.prototype);
	expect(spoof instanceof Error).toBe(true);
	expect(formatDebugValue(spoof)).toBe('{}');
});

test('intentionally formats DOMException as a genuine error', () => {
	const error = new DOMException('operation aborted', 'AbortError');
	expect(JSON.parse(formatDebugValue(error))).toEqual({
		name: 'AbortError',
		message: error.message,
		stack: error.stack,
	});
});
