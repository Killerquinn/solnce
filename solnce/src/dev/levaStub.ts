/**
 * Продакшен-заглушка для leva (подставляется вместо пакета в vite build).
 * Панели нет, а useControls отдаёт значения по умолчанию из той же схемы —
 * сцена выглядит ровно так же, как с панелью без изменений.
 */
import { useState } from "react";

type Schema = Record<string, unknown>;
const FOLDER = "__levaStubFolder";

export function folder(schema: Schema) {
	return { [FOLDER]: true, schema };
}

function defaults(schema: Schema, out: Record<string, unknown>) {
	for (const [key, v] of Object.entries(schema)) {
		if (v && typeof v === "object" && FOLDER in v) {
			defaults((v as unknown as { schema: Schema }).schema, out);
		} else if (v && typeof v === "object" && "value" in v) {
			out[key] = (v as { value: unknown }).value;
		} else {
			out[key] = v;
		}
	}
	return out;
}

// Типы для вызывающего кода берутся из настоящего leva (подмена — только в сборке)
export function useControls(
	nameOrSchema: unknown,
	maybeSchema?: unknown,
): Record<string, unknown> {
	const schema = (
		typeof nameOrSchema === "string" ? maybeSchema : nameOrSchema
	) as Schema;
	const [values] = useState(() => defaults(schema, {}));
	return values;
}

export function Leva() {
	return null;
}
