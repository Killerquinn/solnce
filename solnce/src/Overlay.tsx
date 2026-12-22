import {
	type CSSProperties,
	useCallback,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { audio } from "./audio";
import {
	type LyricLine,
	type LyricsSource,
	lineAt,
	loadLyrics,
	loadOffset,
	parseLrc,
	saveOffset,
} from "./lyrics";
import { shared, smoothstep } from "./shared";

const TRACK_URL = "/zvezdy.mp3";

type Caption = {
	from: number;
	to: number;
	num?: string;
	text?: string;
	kind?: "title" | "end" | "moon" | "links";
};

// Подписи к сценам — по мотивам песни (солнце, звёзды, луна, погасший свет),
// своими словами. Меняйте тексты и тайминги здесь.
const CAPTIONS: Caption[] = [
	{ from: 0, to: 0.11, kind: "title" },
	{ from: 0.14, to: 0.27, num: "I", text: "Бледный свет над спящими домами" },
	{ from: 0.47, to: 0.535, num: "II", text: "Город гасит окна одно за другим" },
	{
		from: 0.565,
		to: 0.645,
		num: "III",
		text: "Ни ответа, ни голоса — только небо",
	},
	{
		from: 0.67,
		to: 0.82,
		num: "IV",
		text: "Ослепнуть от света, к которому летишь",
	},
	{ from: 0.9, to: 2, kind: "end" },
	{ from: 0.93, to: 2, kind: "moon" },
	{ from: 0.92, to: 2, kind: "links" },
];

function VolumeControl({ compact = false }: { compact?: boolean }) {
	const volume = useSyncExternalStore(audio.subscribe, () => audio.volume);
	const testing = useSyncExternalStore(audio.subscribe, () => audio.testing);
	const pct = Math.round(volume * 100);
	return (
		<div className={`volume${compact ? " compact" : ""}`}>
			<span className="volume-label">{compact ? "гр." : "громкость"}</span>
			<input
				type="range"
				min={0}
				max={100}
				step={1}
				value={pct}
				aria-label="Громкость"
				style={{ "--fill": `${pct}%` } as CSSProperties}
				onChange={(e) => audio.setVolume(Number(e.target.value) / 100)}
			/>
			<span className="volume-value">{String(pct).padStart(3, "\u2007")}%</span>
			{!compact && (
				<button
					type="button"
					className={testing ? "active" : ""}
					onClick={() => audio.playTest()}
				>
					{testing ? "♪ звучит…" : "♪ проверить звук"}
				</button>
			)}
		</div>
	);
}

/**
 * Привязка событий сцены к словам: ищем строку со словом и оцениваем момент
 * самого слова по его позиции в строке (LRC размечен по строкам, не по словам).
 */
function wordTime(lines: LyricLine[], word: string) {
	const i = lines.findIndex((l) => l.text.toLowerCase().includes(word));
	if (i < 0) return null;
	const line = lines[i];
	const next = lines[i + 1]?.t ?? line.t + 4;
	const pos =
		line.text.toLowerCase().indexOf(word) / Math.max(1, line.text.length);
	return line.t + pos * (next - line.t);
}

function applyCues(lines: LyricLine[]) {
	const wound = wordTime(lines, "рана");
	const lightsOut = wordTime(lines, "потушит");
	if (wound !== null) shared.cues.wound = wound;
	if (lightsOut !== null) shared.cues.lightsOut = lightsOut;
	// «Ты больше чем Солнце и больше далёкой звезды» — первая строка с «солнц»
	const gi = lines.findIndex((l) => l.text.toLowerCase().includes("солнц"));
	if (gi >= 0) {
		shared.cues.glanceStart = lines[gi].t;
		shared.cues.glanceSun = wordTime(lines, "солнц") ?? lines[gi].t + 2.7;
		shared.cues.glanceEnd = lines[gi + 1]?.t ?? lines[gi].t + 8.3;
	}
	const banStart = wordTime(lines, "перекрест");
	const banPeak = wordTime(lines, "запрет");
	if (banStart !== null && banPeak !== null && banPeak > banStart) {
		shared.cues.banStart = banStart;
		shared.cues.banPeak = banPeak;
	}
}

type TrackState = "checking" | "found" | "missing";
type LyricsState = "loading" | LyricsSource | "none";

const LYRICS_LABEL: Record<LyricsState, string> = {
	loading: "ищу текст…",
	local: "текст: zvezdy.lrc",
	lrclib: "текст: LRCLIB",
	file: "текст: свой файл",
	none: "текст не найден",
};

/** Ждёт, пока у трека станет известна длительность (до таймаута). */
function waitDuration(ms = 4000) {
	return new Promise<number>((resolve) => {
		const el = audio.el;
		if (Number.isFinite(el.duration)) return resolve(el.duration);
		const done = () => resolve(el.duration);
		el.addEventListener("loadedmetadata", done, { once: true });
		setTimeout(done, ms);
	});
}

const fmt = (s: number) => {
	if (!Number.isFinite(s)) return "00:00";
	const m = Math.floor(s / 60);
	const r = Math.floor(s % 60);
	return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
};

export function Overlay() {
	const [started, setStarted] = useState(false);
	const [track, setTrack] = useState<TrackState>("checking");
	const [fileName, setFileName] = useState<string | null>(null);
	const [cinema, setCinemaState] = useState(false);
	const playing = useSyncExternalStore(audio.subscribe, () => audio.playing);
	const [lyricsState, setLyricsState] = useState<LyricsState>("loading");
	const [showLyrics, setShowLyricsState] = useState(true);
	const lyricsRef = useRef<LyricLine[] | null>(null);
	const showLyricsRef = useRef(true);
	const offsetRef = useRef(loadOffset());
	useEffect(() => {
		shared.lyricsOffset = offsetRef.current;
	}, []);
	const slotRefs = useRef<(HTMLParagraphElement | null)[]>([]);
	const nextRef = useRef<HTMLParagraphElement>(null);
	const toastRef = useRef<HTMLDivElement>(null);
	const toastUntil = useRef(0);

	const captionRefs = useRef<(HTMLDivElement | null)[]>([]);
	const barRef = useRef<HTMLDivElement>(null);
	const timeRef = useRef<HTMLSpanElement>(null);
	const hintRef = useRef<HTMLDivElement>(null);

	const setCinema = useCallback((on: boolean) => {
		shared.cinema = on;
		setCinemaState(on);
	}, []);

	// Есть ли трек в public/? (dev-сервер отдаёт index.html на 404, проверяем тип)
	useEffect(() => {
		fetch(TRACK_URL, { method: "HEAD" })
			.then((r) => {
				const type = r.headers.get("content-type") ?? "";
				if (r.ok && type.startsWith("audio")) {
					audio.setSource(TRACK_URL);
					setTrack("found");
				} else setTrack("missing");
			})
			.catch(() => setTrack("missing"));
	}, []);

	const setShowLyrics = (on: boolean) => {
		showLyricsRef.current = on;
		setShowLyricsState(on);
	};

	// Текст песни: локальный .lrc или LRCLIB (после того как узнали длительность)
	useEffect(() => {
		if (track === "checking") return;
		let cancelled = false;
		(async () => {
			const res = await loadLyrics(await waitDuration());
			if (cancelled || lyricsRef.current) return;
			lyricsRef.current = res?.lines ?? null;
			if (res) applyCues(res.lines);
			setLyricsState(res?.source ?? "none");
		})();
		return () => {
			cancelled = true;
		};
	}, [track]);

	const onPickLrc = async (file: File | undefined) => {
		if (!file) return;
		const lines = parseLrc(await file.text());
		if (!lines.length) return;
		lyricsRef.current = lines;
		applyCues(lines);
		setLyricsState("file");
	};

	// [ и ] — сдвиг текста относительно музыки на 0.1 с
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.code !== "BracketLeft" && e.code !== "BracketRight") return;
			const d = e.code === "BracketRight" ? 0.1 : -0.1;
			offsetRef.current = Math.round((offsetRef.current + d) * 10) / 10;
			shared.lyricsOffset = offsetRef.current;
			saveOffset(offsetRef.current);
			const v = offsetRef.current;
			if (toastRef.current) {
				toastRef.current.textContent = `сдвиг текста ${v > 0 ? "+" : ""}${v.toFixed(1)} с · ${v > 0 ? "раньше" : v < 0 ? "позже" : "как в файле"}`;
			}
			toastUntil.current = performance.now() + 1600;
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	// Ручной скролл выключает кино-режим
	useEffect(() => {
		const off = () => {
			if (shared.cinema) setCinema(false);
		};
		const onKey = (e: KeyboardEvent) => {
			if (
				["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Space"].includes(e.code)
			)
				off();
		};
		window.addEventListener("wheel", off, { passive: true });
		window.addEventListener("touchmove", off, { passive: true });
		window.addEventListener("keydown", onKey);
		return () => {
			window.removeEventListener("wheel", off);
			window.removeEventListener("touchmove", off);
			window.removeEventListener("keydown", onKey);
		};
	}, [setCinema]);

	// Титры и прогресс — каждый кадр, без React
	useEffect(() => {
		let raf = 0;
		let last = performance.now();
		// Плавный переход «подписи сцен» ↔ «текст песни»
		let mix = 0;
		let calm = 0; // громкость, сглаженная до ~0.7 с
		let shownIdx = -2;
		let active = 0;
		const slotO = [0, 0];
		const tick = () => {
			const now = performance.now();
			const dt = Math.min(0.1, (now - last) / 1000);
			last = now;
			const p = shared.progress;

			calm += (audio.level - calm) * (1 - Math.exp(-dt * 1.5));
			const lines = lyricsRef.current;
			const lyricsOn = !!lines && showLyricsRef.current && audio.playing;
			mix += ((lyricsOn ? 1 : 0) - mix) * (1 - Math.exp(-dt * 4));

			if (lines) {
				const t = audio.el.currentTime + offsetRef.current;
				const idx = lineAt(lines, t);
				const line = idx >= 0 ? lines[idx] : null;
				// Паузы размечены в LRC пустыми строками; на случай без разметки —
				// строка гаснет через 12 с (самая длинная строка в треке ~8 с)
				const visible = !!line && line.text !== "" && t - line.t < 12;
				const want = visible ? idx : -1;
				if (want !== shownIdx) {
					shownIdx = want;
					active = 1 - active;
					const el = slotRefs.current[active];
					if (el) el.textContent = line && visible ? line.text : "";
					const next = lines[idx + 1];
					if (nextRef.current) {
						nextRef.current.textContent = next?.text ?? "";
						nextRef.current.dataset.t = String(next?.t ?? -1);
					}
				}
				slotRefs.current.forEach((el, i) => {
					if (!el) return;
					const target = i === active && shownIdx >= 0 ? 1 : 0;
					slotO[i] +=
						(target - slotO[i]) * (1 - Math.exp(-dt * (target ? 7 : 5)));
					const o = slotO[i] * mix;
					el.style.opacity = String(o);
					el.style.transform = `translate(-50%, ${(1 - slotO[i]) * (target ? 16 : -12)}px)`;
					el.style.filter = `blur(${(1 - slotO[i]) * 8}px)`;
					// Свечение текста — от медленно сглаженной громкости, без дрожи
					const glow = 18 + calm * 40;
					el.style.textShadow = `0 2px 30px #000, 0 0 ${glow.toFixed(0)}px rgba(180, 205, 255, ${(0.15 + calm * 0.45).toFixed(2)})`;
				});
				if (nextRef.current) {
					const nt = Number(nextRef.current.dataset.t);
					const soon = nt >= 0 && nt - t < 6 ? 1 : 0;
					nextRef.current.style.opacity = String(0.3 * soon * mix);
				}
			}
			if (toastRef.current) {
				toastRef.current.style.opacity = now < toastUntil.current ? "1" : "0";
			}

			CAPTIONS.forEach((c, i) => {
				const el = captionRefs.current[i];
				if (!el) return;
				const fadeIn = c.from === 0 ? 1 : smoothstep(c.from, c.from + 0.035, p);
				const fadeOut = 1 - smoothstep(c.to - 0.035, c.to, p);
				// Пока звучит текст песни, подписи сцен уступают ему место
				const o = fadeIn * fadeOut * (c.kind ? 1 : 1 - mix);
				el.style.opacity = String(o);
				el.style.transform = `translate(-50%, ${(1 - o) * 14}px)`;
				el.style.filter = `blur(${(1 - o) * 6}px)`;
				el.style.visibility = o < 0.002 ? "hidden" : "visible";
			});
			if (barRef.current) barRef.current.style.transform = `scaleX(${p})`;
			if (hintRef.current)
				hintRef.current.style.opacity = String(1 - smoothstep(0.01, 0.05, p));
			if (timeRef.current) {
				timeRef.current.textContent = audio.el.src
					? `${fmt(audio.el.currentTime)} / ${fmt(audio.el.duration)}`
					: `${String(Math.round(p * 100)).padStart(3, "0")}%`;
			}
			raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
	}, []);

	const hasAudio = track === "found" || fileName !== null;

	const startCinema = async () => {
		const dur = audio.el.duration;
		if (Number.isFinite(dur) && dur > 0) {
			audio.el.currentTime =
				shared.progress > 0.985 ? 0 : shared.progress * dur;
		}
		setCinema(true);
		try {
			await audio.play();
		} catch {
			setCinema(false);
		}
	};

	const onPickFile = (file: File | undefined) => {
		if (!file) return;
		audio.setSource(URL.createObjectURL(file));
		setFileName(file.name);
	};

	const begin = async (withSound: boolean) => {
		setStarted(true);
		if (withSound && hasAudio) await startCinema();
	};

	const togglePlay = async () => {
		if (playing) {
			audio.pause();
			setCinema(false);
		} else await startCinema();
	};

	return (
		<>
			<div className="letterbox top" />
			<div className="letterbox bottom" />

			{started &&
				CAPTIONS.map((c, i) => (
					<div
						key={c.from}
						ref={(el) => {
							captionRefs.current[i] = el;
						}}
						className={`caption ${c.kind ?? "line"}`}
					>
						{c.kind === "title" && (
							<>
								<div className="kicker">молчат дома</div>
								<h1>ЗВЁЗДЫ</h1>
								<div className="kicker dim">визуальная интерпретация</div>
							</>
						)}
						{c.kind === "end" && (
							<>
								<h2>ЗВЁЗДЫ</h2>
								<div className="kicker">молчат дома</div>
								<div className="credits">
									<span>солнце</span>
									<span>звёзды</span>
									<span>луна</span>
								</div>
							</>
						)}
						{c.kind === "links" && (
							<nav className="end-links">
								<a
									href="https://github.com/killerquinn"
									target="_blank"
									rel="noopener noreferrer"
								>
									github
								</a>
								<a
									href="https://otta.fans/adm"
									target="_blank"
									rel="noopener noreferrer"
								>
									otta.fans
								</a>
								<a
									href="https://t.me/whileimhere"
									target="_blank"
									rel="noopener noreferrer"
								>
									telegram
								</a>
							</nav>
						)}
						{c.kind === "moon" && (
							<div className="kicker dim">
								покрутите луну — на обороте кое-что есть
							</div>
						)}
						{c.text && (
							<>
								<span className="num">{c.num}</span>
								<p>{c.text}</p>
							</>
						)}
					</div>
				))}

			{started && (
				<div className="lyrics" aria-live="polite">
					{[0, 1].map((i) => (
						<p
							key={i}
							className="lyric-line"
							ref={(el) => {
								slotRefs.current[i] = el;
							}}
						/>
					))}
					<p className="lyric-next" ref={nextRef} />
				</div>
			)}
			<div className="toast" ref={toastRef} />

			<div className="hint" ref={hintRef} hidden={!started}>
				<span>не листайте вниз, чтобы продолжить в формате «кино»</span>
				<i />
			</div>

			<div className="hud">
				<div className="hud-left">
					<span className="rec" data-on={playing} />
					<span>МОЛЧАТ ДОМА — ЗВЁЗДЫ</span>
					<span className="time" ref={timeRef} />
				</div>
				<div className="hud-right">
					<VolumeControl compact />
					{lyricsState !== "loading" && lyricsState !== "none" && (
						<button
							type="button"
							className={showLyrics ? "active" : ""}
							title="[ и ] — сдвинуть текст на 0.1 с"
							onClick={() => setShowLyrics(!showLyrics)}
						>
							текст
						</button>
					)}
					{hasAudio && (
						<button type="button" onClick={togglePlay}>
							{playing ? "❚❚ пауза" : "▶ играть"}
						</button>
					)}
					{hasAudio && (
						<button
							type="button"
							className={cinema ? "active" : ""}
							onClick={() => (cinema ? setCinema(false) : startCinema())}
						>
							кино-режим
						</button>
					)}
					<label className="file">
						{fileName ? "сменить трек" : "свой трек"}
						<input
							type="file"
							accept="audio/*"
							onChange={(e) => onPickFile(e.target.files?.[0])}
						/>
					</label>
				</div>
				<div className="bar">
					<div ref={barRef} />
				</div>
			</div>

			{!started && (
				<div className="gate">
					<div className="gate-inner">
						<div className="kicker">молчат дома</div>
						<h1>ЗВЁЗДЫ</h1>
						<p className="gate-sub">
							синематик в трёх измерениях · наушники приветствуются
						</p>
						<VolumeControl />
						<p className="gate-note volume-note">
							нажмите «проверить звук» и выставьте комфортный уровень — трек
							будет звучать примерно так же громко
						</p>
						<div className="gate-actions">
							{hasAudio ? (
								<button
									type="button"
									className="primary"
									onClick={() => begin(true)}
								>
									▶ смотреть со звуком
								</button>
							) : (
								<label className="primary file">
									{track === "checking" ? "ищу трек…" : "выбрать трек с диска"}
									<input
										type="file"
										accept="audio/*"
										onChange={(e) => onPickFile(e.target.files?.[0])}
									/>
								</label>
							)}
							<button type="button" onClick={() => begin(false)}>
								без звука
							</button>
						</div>
						{fileName && <p className="gate-note">трек: {fileName}</p>}
						<p className="gate-note lyrics-note">
							{LYRICS_LABEL[lyricsState]} ·{" "}
							<label className="link">
								загрузить свой .lrc
								<input
									type="file"
									accept=".lrc,text/plain"
									onChange={(e) => onPickLrc(e.target.files?.[0])}
								/>
							</label>
						</p>
						{track === "missing" && !fileName && (
							<p className="gate-note">
								или положите файл в <code>public/zvezdy.mp3</code>
							</p>
						)}
					</div>
				</div>
			)}
		</>
	);
}
