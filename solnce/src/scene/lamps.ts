import * as THREE from "three";
import { rng } from "../shared";
import { CROSS_Z, ROAD_HALF } from "./layout";

const LAMP_X = 6.3;
const LAMP_STEP = 36;
const LAMPS_PER_SIDE = 8;

/** Редкие фонари вдоль улицы; часть не горит. xyz — плафон, w — яркость. */
function makeLamps() {
	const r = rng(404);
	const out: THREE.Vector4[] = [];
	for (const side of [-1, 1]) {
		for (let k = 0; k < LAMPS_PER_SIDE; k++) {
			const z = 56 - k * LAMP_STEP - (side > 0 ? LAMP_STEP / 2 : 0);
			const on = r() > 0.3;
			out.push(
				new THREE.Vector4(side * LAMP_X, 7.1, z, on ? 0.6 + r() * 0.4 : 0),
			);
		}
	}
	// Поперечная улица свободна от фонарей; на углах перекрёстка — по фонарю
	const clear = out.filter((l) => Math.abs(l.z - CROSS_Z) > ROAD_HALF + 4);
	for (const side of [-1, 1]) {
		for (const dz of [ROAD_HALF + 4.5, -(ROAD_HALF + 4.5)]) {
			clear.push(new THREE.Vector4(side * LAMP_X, 7.1, CROSS_Z + dz, 0.75));
		}
	}
	return clear;
}

export const LAMPS = makeLamps();
