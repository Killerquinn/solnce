// Синхронизированный текст (LRC).
// Источник: локальный public/zvezdy.lrc, а если его нет — LRCLIB (lrclib.net).
// Текст в репозитории не хранится, загружается в браузере зрителя.

export type LyricLine = { t: number; text: string };

const LOCAL_URL = "/zvezdy.lrc";
const ARTIST = "Molchat Doma";
const TRACK = "Звёзды";
const OFFSET_KEY = "zvezdy:lyrics-offset";

/** Разбор LRC: поддерживает несколько меток на строке и [offset:±мс]. */
export function parseLrc(src: string): LyricLine[] {
	const out: LyricLine[] = [];
	let offset = 0;
	const tag = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;
	for (const raw of src.split(/\r?\n/)) {
		const off = raw.match(/^\[offset:\s*([+-]?\d+)\s*\]/i);
		if (off) {
			offset = Number(off[1]) / 1000;
			continue;
		}
		const times: number[] = [];
		let last = 0;
		for (const m of raw.matchAll(tag)) {
			times.push(Number(m[1]) * 60 + Number(m[2].replace(":", ".")));
			last = (m.index ?? 0) + m[0].length;
		}
		if (!times.length) continue;
		const text = raw.slice(last).trim();
		for (const t of times) out.push({ t: Math.max(0, t - offset), text });
	}
	return out.sort((a, b) => a.t - b.t);
}

type LrclibItem = { duration: number; syncedLyrics: string | null };

/** Ищет текст в LRCLIB и берёт вариант, ближайший по длительности к треку. */
async function fromLrclib(duration: number): Promise<string | null> {
	const q = new URLSearchParams({ artist_name: ARTIST, track_name: TRACK });
	const r = await fetch(`https://lrclib.net/api/search?${q}`);
	if (!r.ok) return null;
	const items = ((await r.json()) as LrclibItem[]).filter(
		(x) => x.syncedLyrics,
	);
	if (!items.length) return null;
	const best = Number.isFinite(duration)
		? items.reduce((a, b) =>
				Math.abs(a.duration - duration) <= Math.abs(b.duration - duration)
					? a
					: b,
			)
		: items[0];
	return best.syncedLyrics;
}

export type LyricsSource = "local" | "lrclib" | "file";

export async function loadLyrics(
	duration: number,
): Promise<{ lines: LyricLine[]; source: LyricsSource } | null> {
	try {
		const r = await fetch(LOCAL_URL);
		const type = r.headers.get("content-type") ?? "";
		// dev-сервер на 404 отдаёт index.html — отсекаем по типу
		if (r.ok && !type.includes("html")) {
			const lines = parseLrc(await r.text());
			if (lines.length) return { lines, source: "local" };
		}
	} catch {
		/* нет локального файла — идём в LRCLIB */
	}
	try {
		const text = await fromLrclib(duration);
		if (text) {
			const lines = parseLrc(text);
			if (lines.length) return { lines, source: "lrclib" };
		}
	} catch {
		/* сеть недоступна */
	}
	return null;
}

/** Индекс строки, активной в момент t (−1 — до первой). */
export function lineAt(lines: LyricLine[], t: number) {
	let lo = 0;
	let hi = lines.length - 1;
	let ans = -1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (lines[mid].t <= t) {
			ans = mid;
			lo = mid + 1;
		} else hi = mid - 1;
	}
	return ans;
}

export function loadOffset() {
	const v = Number(localStorage.getItem(OFFSET_KEY));
	return Number.isFinite(v) ? v : 0;
}

export function saveOffset(v: number) {
	localStorage.setItem(OFFSET_KEY, String(v));
}
