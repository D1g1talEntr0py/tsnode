import path from 'node:path';
import { tmpdir } from '../temporary-directory';

export const isWindows = process.platform === 'win32';

/** Returns the IPC pipe path for the given process ID.
 * @param processId The process ID for which to generate the IPC pipe path.
 * @returns The IPC pipe path as a string.
 */
export const getPipePath = (processId: number) => {
	const pipePath = path.join(tmpdir, `${processId}.pipe`);

	return isWindows ? `\\\\?\\pipe\\${pipePath}` : pipePath;
};