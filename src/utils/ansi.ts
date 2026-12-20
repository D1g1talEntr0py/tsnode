let colorsEnabled = (process.stdout.isTTY	&& process.env['NO_COLOR'] === undefined && process.env['TERM'] !== 'dumb');

/** Applies ANSI escape codes to the given text.
 * @param openCode - The ANSI code to start the formatting.
 * @param closeCode - The ANSI code to end the formatting.
 * @param text - The text to apply the formatting to.
 * @returns The formatted text if colors are enabled, otherwise the original text.
 */
const applyAnsi = (openCode: number, closeCode: number, text: string) => colorsEnabled ? `\u001B[${openCode}m${text}\u001B[${closeCode}m` : text;

/** Creates a color function that applies the given ANSI codes to text.
 * @param openCode - The ANSI code to start the formatting.
 * @param closeCode - The ANSI code to end the formatting.
 * @returns A function that applies the formatting to a given text.
 */
const createColor = (openCode: number, closeCode: number) => (text: string) => applyAnsi(openCode, closeCode, text);

export const setColorEnabled = (enabled: boolean) => void (colorsEnabled = enabled);
export const gray = createColor(90, 39);
export const lightCyan = createColor(96, 39);
export const lightMagenta = createColor(95, 39);
export const lightGreen = createColor(92, 39);
export const yellow = createColor(33, 39);
export const bgBlue = createColor(44, 49);
export const bgGray = createColor(100, 49);