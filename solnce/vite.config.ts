import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const stub = (file: string) =>
	fileURLToPath(new URL(`./src/dev/${file}`, import.meta.url));

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
	plugins: [react()],
	// Дев-инструменты (панель leva и счётчик r3f-perf) — только в разработке.
	// В продакшен-сборке пакеты подменяются заглушками и не попадают в бандл.
	resolve:
		command === "build"
			? {
					alias: { leva: stub("levaStub.ts"), "r3f-perf": stub("perfStub.ts") },
				}
			: {},
}));
