import { writeSync } from 'node:fs';
import { Json } from './json';
import { setColorEnabled, bgBlue, bgGray } from './ansi';

const debugEnabled = Number(process.env['TSNODE_DEBUG']);

// Force colors in debug mode
if (debugEnabled) { setColorEnabled(true) }

/** Creates a replacer function for JSON serialization that handles circular references and special types.
 * @returns A function suitable for use as a JSON replacer.
 */
const createReplacer = (() => {
	const seen = new WeakSet<object>();

	return (_key: string, currentValue: unknown) => {
		switch (typeof currentValue) {
			case 'bigint': return `${currentValue.toString()}n`;
			case 'function': return `[Function ${currentValue.name || 'anonymous'}]`;
			case 'symbol': return currentValue.toString();
			case 'object': {
				if (currentValue !== null) {
					if (seen.has(currentValue)) { return '[Circular]' }
					seen.add(currentValue);
				}
			}
		}

		return currentValue;
	};
});

/** Formats a value for debug output, handling strings, errors, and other types.
 * @param value - The value to format for debug output.
 * @returns A string representation of the value suitable for debug output.
 */
const formatDebugValue = (value: unknown) => {
	if (typeof value === 'string') { return value }

	if (Error.isError(value)) {
		return Json.serialize({ name: value.name, message: value.message, stack: value.stack, cause: value.cause }, null, 2);
	}

	try {
		const serialized = Json.serialize(value, createReplacer(), 2);

		if (serialized !== undefined) { return serialized }
	} catch { /* ignore */ }

	return String(value);
};

/** Creates a log function for the given name.
 * @param name - The name to include in the log output.
 * @returns A function that logs messages at the specified debug level.
 */
const createLog = (name: string) => (level: number, ...args: unknown[]) => {
	if (!debugEnabled || level > debugEnabled) { return }

	writeSync(1, `${`${bgGray(` tsnode P${process.pid} `)} ${name}`} ${args.map(formatDebugValue).join(' ')}\n`);
};

const logEsm = createLog(bgBlue(' ESM '));

export { debugEnabled, formatDebugValue, logEsm };