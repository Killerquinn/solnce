import { audio } from "./audio";
import { shared, smoothstep } from "./shared";

const TRACK_FALLBACK = 230;

/** Длительность трека (или длина «фильма» без звука). */
export function filmDuration() {
	const d = audio.el.duration;
	return Number.isFinite(d) && d > 0 ? d : TRACK_FALLBACK;
}

/**
 * «Время фильма» в секундах трека. Пока играет музыка — точное время трека,
 * без звука — из прогресса скролла. Так события по тексту работают в обоих режимах
 * и корректно откатываются при прокрутке назад.
 */
export function filmTime() {
	return audio.playing
		? audio.el.currentTime
		: shared.progress * filmDuration();
}

/** Момент события с учётом сдвига текста. */
export function cueTime(cue: number) {
	return cue - shared.lyricsOffset;
}

/** Огибающая: плавно вверх за `attack`, держится `hold`, плавно вниз за `release`. */
export function envelope(
	t: number,
	start: number,
	attack: number,
	hold: number,
	release: number,
) {
	return (
		smoothstep(start, start + attack, t) *
		(1 - smoothstep(start + attack + hold, start + attack + hold + release, t))
	);
}
