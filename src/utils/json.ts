/**
 * Creates a "branded" type with nominal typing.
 * This adds a unique, non-existent property to 'BaseType' to make it
 * incompatible with other types that are structurally the same.
 *
 * @template BaseType - The base type to brand
 * @template Tag - A readable brand identifier
 *
 * @example
 * type Path = Brand<BaseType, 'Path'>;
 *
 * @example Generic brands:
 * type JsonString<T> = Brand<string, T>;
 */
declare const BrandTag: unique symbol;
type Brand<BaseType, Tag> = BaseType & { readonly [BrandTag]: Tag };

type Replacer = ((key: string, value: unknown) => unknown) | (number | string)[] | null;

// JSON types
export type JsonString<T> = Brand<string, T>;
export type JsonDecoder<T> = (value: unknown) => T | undefined;
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** A utility class for JSON serialization and deserialization. */
export class Json {
	/** Parse a JSON string without claiming a decoded shape.
	 * @param jsonString The JSON string to parse.
	 */
	static parse: <T = JsonValue>(jsonString: string, transformer?: (key: string, value: unknown) => unknown) => T = JSON.parse;

	/** Parse and decode a JSON string.
	 * @param jsonString The JSON string to parse.
	 * @param decoder Validates and converts the parsed value.
	 */
	static decode<T>(jsonString: string, decoder: JsonDecoder<T>): T | undefined {
		return decoder(Json.parse(jsonString));
	}

	/** Serialize an object of type T into a JSON string.
	 * @param data The object to serialize.
	 * @returns The branded JSON string representing the serialized object.
	 */
	static serialize = JSON.stringify as <T>(value: T, replacer?: Replacer, space?: string | number) => JsonString<T>;
}