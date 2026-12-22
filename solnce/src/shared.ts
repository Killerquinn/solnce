import * as THREE from "three";

/** Общее изменяемое состояние между Canvas и HTML-оверлеем (без ре-рендеров). */
export const shared = {
	/** Прогресс фильма 0..1 (сглаженный скролл) */
	progress: 0,
	/** Сила «гиперпрыжка» 0..1 */
	warp: 0,
	/** Кино-режим: скролл ведёт музыка */
	cinema: false,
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

export const FOG_COLOR = new THREE.Color("#05070d");
export const FOG_DENSITY = 0.009;
