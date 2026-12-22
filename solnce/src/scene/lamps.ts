import * as THREE from "three";
import { rng } from "../shared";
import { CROSS_Z, ROAD_HALF } from "./layout";

/*
 * Фонари.
 *  — До перекрёстка: прямой столб с круглым матовым плафоном-шаром,
 *    тёплый белый свет с ореолом.
 *  — После перекрёстка: скандинавский стиль 80–90-х — тонкая серая труба ~9 м,
 *    изогнутый кронштейн над дорогой, плоский вытянутый светильник, натрий.
 *  — Дальше по улице светильники висят на тросах над серединой дороги.
 */

export type LampKind = "globe" | "arm" | "wire";

/** Столбы стоят на тротуаре */
export const POLE_X = 7.6;
/** Шар: высота и положение столба */
export const GLOBE_Y = 5.9;
export const GLOBE_X = 7.4;
/** Кронштейн: вылет к дороге и высота светильника */
export const ARM_REACH = 2.6;
export const ARM_HEAD_Y = 9.55;
/** Светильник на тросе */
export const WIRE_HEAD_Y = 9.3;
/** С какого z начинаются тросы (дальше по улице) */
const WIRE_FROM_Z = -180;

export type LampInfo = {
	kind: LampKind;
	/** Сторона улицы для столбов (−1 слева, +1 справа) */
	side: -1 | 1;
	/** Иногда слегка мерцает */
	flickers: boolean;
	seed: number;
};

/** Цвет света: шары — тёплый белый, натрий — оранжево-жёлтый */
export const GLOBE_COLOR = new THREE.Color(1.0, 0.84, 0.62);
export const SODIUM_COLOR = new THREE.Color(1.0, 0.45, 0.08);

function makeLamps() {
	const r = rng(404);
	const pos: THREE.Vector4[] = [];
	const info: LampInfo[] = [];
	const add = (
		x: number,
		y: number,
		z: number,
		w: number,
		i: Omit<LampInfo, "seed">,
	) => {
		pos.push(new THREE.Vector4(x, y, z, w));
		info.push({ ...i, seed: r() });
	};
	const nearEdge = CROSS_Z + ROAD_HALF + 4.5; // ближний край перекрёстка
	const farEdge = CROSS_Z - ROAD_HALF - 4.5; // дальний край

	// Шары — до перекрёстка, в шахматном порядке; часть не горит
	for (const side of [-1, 1] as const) {
		for (let z = 56 - (side > 0 ? 15 : 0); z > nearEdge + 6; z -= 30) {
			const on = r() > 0.25;
			// Шары горят ровно (мерцают только натриевые)
			add(side * GLOBE_X, GLOBE_Y, z, on ? 0.6 + r() * 0.4 : 0, {
				kind: "globe",
				side,
				flickers: false,
			});
			r();
		}
		add(side * GLOBE_X, GLOBE_Y, nearEdge, 0.8, {
			kind: "globe",
			side,
			flickers: false,
		});
	}

	// Кронштейны — после перекрёстка (и на дальних углах)
	for (const side of [-1, 1] as const) {
		add(side * (POLE_X - ARM_REACH), ARM_HEAD_Y, farEdge, 0.8, {
			kind: "arm",
			side,
			flickers: false,
		});
		for (
			let z = farEdge - 34 + (side > 0 ? 17 : 0);
			z > WIRE_FROM_Z + 8;
			z -= 34
		) {
			const on = r() > 0.2;
			add(
				side * (POLE_X - ARM_REACH),
				ARM_HEAD_Y,
				z,
				on ? 0.65 + r() * 0.35 : 0,
				{
					kind: "arm",
					side,
					flickers: on && r() > 0.7,
				},
			);
		}
	}

	// Тросы над серединой дороги — дальше по улице
	for (let z = WIRE_FROM_Z; z > -320; z -= 30) {
		const on = r() > 0.15;
		add(0, WIRE_HEAD_Y, z, on ? 0.65 + r() * 0.35 : 0, {
			kind: "wire",
			side: 1,
			flickers: on && r() > 0.75,
		});
	}
	return { pos, info };
}

const made = makeLamps();
/** xyz — светильник (источник света), w — яркость (0 — не горит) */
export const LAMPS = made.pos;
export const LAMP_INFO = made.info;
/** Цвет света каждого фонаря (для освещения земли) */
export const LAMP_COLORS = LAMP_INFO.map((i) =>
	(i.kind === "globe" ? GLOBE_COLOR : SODIUM_COLOR).clone(),
);
/** Те же фонари с текущей яркостью (мерцание) — это значение получает шейдер освещения */
export const LAMPS_LIVE = LAMPS.map((v) => v.clone());

/**
 * Редкое мерцание: большую часть времени фонарь горит ровно, иногда —
 * короткая серия провалов яркости. 1 — ровный свет.
 */
export function lampFlicker(info: LampInfo, t: number, amount: number) {
	if (!info.flickers || amount <= 0) return 1;
	const s = info.seed;
	const slow =
		Math.sin(t * (0.19 + s * 0.17) + s * 40) *
		Math.sin(t * (0.07 + s * 0.05) + s * 11);
	if (slow < 0.55) return 1;
	const fast =
		Math.sin(t * 37 + s * 9) * Math.sin(t * 13.3 + s * 3) +
		Math.sin(t * 61 + s);
	// Лёгкий провал яркости, а не мигание
	return 1 - amount * (fast > 0.2 ? 0.04 : 0.22);
}
