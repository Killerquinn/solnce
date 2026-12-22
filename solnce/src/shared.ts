import * as THREE from "three";

/** Общее изменяемое состояние между Canvas и HTML-оверлеем (без ре-рендеров). */
export const shared = {
	/** Прогресс фильма 0..1 (сглаженный скролл) */
	progress: 0,
	/** Сила «гиперпрыжка» 0..1 */
	warp: 0,
	/** Кино-режим: скролл ведёт музыка */
	cinema: false,
	/** Вход в гиперпрыжок: 0→1 за полсекунды до первой ноты — кадр стягивается в точку */
	pull: 0,
	/** Взрыв лучей на первой ноте: 1 в момент удара, затухает */
	boost: 0,
	/** Белая вспышка на последнем аккорде */
	flash: 0,
	/** Чистый кадр после последнего аккорда: 1 — без зерна, пикселей и эффектов камеры */
	clean: 0,
	/** Сдвиг текста песни, с (клавиши [ и ]) — события по тексту сдвигаются вместе с ним */
	lyricsOffset: 0,
	/**
	 * Моменты в треке (с), привязанные к словам песни. Уточняются по загруженному
	 * LRC; если текст не загрузился — остаются эти значения (измерены по LRC).
	 */
	/** Моменты самой музыки (с) — найдены анализом трека, от текста не зависят */
	music: {
		/** Первая нота новой части после паузы ударных — взрыв лучей */
		entry: 157.62,
		/** Последний аккорд — белая вспышка, дальше тишина */
		lastChord: 222.1,
	},
	cues: {
		/** «рана» — красное окно */
		wound: 67.2,
		/** «Мир потушит свет» — звёзды гаснут */
		lightsOut: 120.2,
		/** «На перекрёстке твоих мыслей…» — светофор краснеет (слово «перекрёстке») */
		banStart: 106.0,
		/** «…запрет» — красный на полной яркости */
		banPeak: 109.5,
		/** «Ты больше чем Солнце…» — взгляд вверх: начало строки → луна */
		glanceStart: 54.13,
		/** …«Солнце» → взгляд переходит на солнце */
		glanceSun: 56.83,
		/** конец строки → взгляд возвращается на улицу */
		glanceEnd: 62.42,
	},
};

/** Точка над крышами, откуда начинается подъём к звёздам. */
export const P0 = new THREE.Vector3(0, 40, -95);
/** Направление полёта к звезде (вверх и вперёд). */
export const DIR = new THREE.Vector3(0, 1, -0.9).normalize();
/** Ортонормальный базис вокруг DIR. */
export const AXIS_U = new THREE.Vector3(1, 0, 0);
export const AXIS_V = new THREE.Vector3().crossVectors(DIR, AXIS_U).normalize();

export const alongDir = (s: number) => P0.clone().addScaledVector(DIR, s);

/** Детерминированный генератор случайных чисел. */
export function rng(seed: number) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export const smoothstep = (a: number, b: number, x: number) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};

/** Направление на луну над кварталом (она «на бесконечности», следует за камерой) */
export const MOON_SKY_DIR = new THREE.Vector3(-0.32, 0.52, -0.8).normalize();
/** Где висит солнце */
export const SUN_POS = alongDir(1150);

export const FOG_COLOR = new THREE.Color("#05070d");
export const FOG_DENSITY = 0.009;

/* Меш солнца: Sky кладёт его сюда при монтировании, Effects подключает GodRays,
   только когда меш уже есть (GodRaysEffect падает с пустым источником). */
let sunMesh: THREE.Mesh | null = null;
const sunListeners = new Set<() => void>();
export const sunStore = {
	get: () => sunMesh,
	set(m: THREE.Mesh | null) {
		if (m === sunMesh) return;
		sunMesh = m;
		for (const fn of sunListeners) fn();
	},
	subscribe(fn: () => void) {
		sunListeners.add(fn);
		return () => {
			sunListeners.delete(fn);
		};
	},
};

/** Насколько «включены» эффекты солнца: плавно, когда камера подлетает к нему. */
export const sunFx = (progress: number) => smoothstep(0.84, 0.97, progress);
