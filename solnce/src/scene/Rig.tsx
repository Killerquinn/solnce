import { useFrame } from "@react-three/fiber";
import { useMemo } from "react";
import * as THREE from "three";
import { audio } from "../audio";
import { alongDir, P0, shared, smoothstep } from "../shared";

/** Ключевые кадры: [время 0..1, позиция камеры, точка взгляда] */
const KEYS: [number, THREE.Vector3, THREE.Vector3][] = [
	[0.0, new THREE.Vector3(0, 1.7, 48), new THREE.Vector3(0, 6, 0)],
	[0.16, new THREE.Vector3(-0.8, 1.8, 18), new THREE.Vector3(0, 7, -30)],
	[0.32, new THREE.Vector3(1.6, 2.6, -22), new THREE.Vector3(-2, 11, -75)],
	[0.46, new THREE.Vector3(0.5, 9, -58), new THREE.Vector3(0, 45, -105)],
	[0.58, new THREE.Vector3(0, 28, -82), alongDir(80)],
	[0.66, P0.clone(), alongDir(200)],
	[0.88, alongDir(520), alongDir(800)],
	[1.0, alongDir(600), alongDir(1150)],
];

const times = KEYS.map((k) => k[0]);

function toCurveParam(t: number) {
	const n = times.length;
	for (let i = 0; i < n - 1; i++) {
		if (t <= times[i + 1]) {
			const local = (t - times[i]) / (times[i + 1] - times[i]);
			return (i + local) / (n - 1);
		}
	}
	return 1;
}

export function Rig() {
	const posCurve = useMemo(
		() =>
			new THREE.CatmullRomCurve3(
				KEYS.map((k) => k[1]),
				false,
				"centripetal",
			),
		[],
	);
	const lookCurve = useMemo(
		() =>
			new THREE.CatmullRomCurve3(
				KEYS.map((k) => k[2]),
				false,
				"centripetal",
			),
		[],
	);
	const tmpPos = useMemo(() => new THREE.Vector3(), []);
	const tmpLook = useMemo(() => new THREE.Vector3(), []);
	const look = useMemo(() => new THREE.Vector3(0, 6, 0), []);

	useFrame((state, dt) => {
		audio.update(dt);

		// Обычная прокрутка страницы; кино-режим ведёт её за музыкой
		const max = Math.max(
			1,
			document.documentElement.scrollHeight - window.innerHeight,
		);
		const dur = audio.el.duration;
		if (shared.cinema && audio.playing && Number.isFinite(dur) && dur > 0) {
			window.scrollTo(0, (audio.el.currentTime / dur) * max);
		}
		const target = THREE.MathUtils.clamp(window.scrollY / max, 0, 1);
		shared.progress += (target - shared.progress) * (1 - Math.exp(-dt * 3.5));
		const t = shared.progress;
		shared.warp = smoothstep(0.64, 0.72, t) * (1 - smoothstep(0.86, 0.95, t));

		const u = toCurveParam(t);
		posCurve.getPoint(u, tmpPos);
		lookCurve.getPoint(u, tmpLook);

		// «Ручная камера» в городе и лёгкий параллакс от мыши
		const time = state.clock.elapsedTime;
		const hand = 1 - smoothstep(0.55, 0.7, t);
		tmpPos.x += Math.sin(time * 0.7) * 0.06 * hand + state.pointer.x * 0.6;
		tmpPos.y +=
			Math.sin(time * 0.9 + 1.3) * 0.05 * hand + state.pointer.y * 0.3;
		// Дрожь на гиперпрыжке
		const shake = shared.warp * (0.25 + audio.bass * 0.6);
		tmpPos.x += (Math.random() - 0.5) * shake;
		tmpPos.y += (Math.random() - 0.5) * shake;

		state.camera.position.lerp(tmpPos, 1 - Math.exp(-dt * 6));
		look.lerp(tmpLook, 1 - Math.exp(-dt * 4));
		state.camera.lookAt(look);

		const cam = state.camera as THREE.PerspectiveCamera;
		const fov = 50 + shared.warp * 32 + smoothstep(0.92, 1, t) * -8;
		if (Math.abs(cam.fov - fov) > 0.01) {
			cam.fov = fov;
			cam.updateProjectionMatrix();
		}
	});

	return null;
}
