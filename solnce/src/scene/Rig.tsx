import { useFrame } from "@react-three/fiber";
import { useControls } from "leva";
import { useMemo } from "react";
import * as THREE from "three";
import { audio } from "../audio";
import {
	alongDir,
	MOON_SKY_DIR,
	P0,
	SUN_POS,
	shared,
	smoothstep,
} from "../shared";
import { cueTime, filmTime } from "../timeline";

/** Ключевые кадры: [время 0..1, позиция камеры, точка взгляда] */
// Тайминги — в долях трека (230 с): улица («тоннель») длится до стыка строк
// «Мир потушит свет» (119.4 с) и «…кричи — не кричи» (125.7 с); на «кричи»
// камера уже поднимается. Гиперпрыжок (0.69+) не тронут.
const KEYS: [number, THREE.Vector3, THREE.Vector3][] = [
	// Снежная улица, машины — длинный проход между домами
	[0.0, new THREE.Vector3(0, 1.7, 48), new THREE.Vector3(0, 5, 0)],
	[0.13, new THREE.Vector3(-0.8, 1.8, 22), new THREE.Vector3(0, 6, -30)],
	[0.26, new THREE.Vector3(1.4, 2.2, -8), new THREE.Vector3(-2, 8, -60)],
	[0.4, new THREE.Vector3(-1, 2.4, -40), new THREE.Vector3(0, 9, -95)],
	// Перекрёсток в 1:48: камера поворачивает голову влево, вдоль поперечной улицы,
	// и возвращается к главной (центр перекрёстка — CROSS_Z в layout.ts)
	[0.448, new THREE.Vector3(-0.2, 2.45, -54), new THREE.Vector3(-8, 8, -100)],
	[0.469, new THREE.Vector3(0.3, 2.5, -59.3), new THREE.Vector3(-60, 6, -63)],
	// …и держит взгляд на красном светофоре до конца строки («…на мне — запрет»)
	[0.479, new THREE.Vector3(0.45, 2.52, -61.4), new THREE.Vector3(-58, 6, -66)],
	[0.494, new THREE.Vector3(0.65, 2.56, -64.6), new THREE.Vector3(-5, 9, -118)],
	// «Мир потушит свет» — ещё на улице, окна гаснут, взгляд вдоль улицы
	[0.5, new THREE.Vector3(0.8, 2.6, -66), new THREE.Vector3(0, 10, -125)],
	[0.528, new THREE.Vector3(0.5, 2.9, -74), new THREE.Vector3(0, 11, -130)],
	// Стык строк → «…кричи — не кричи»: взгляд вверх и подъём над крышами
	[0.548, new THREE.Vector3(0.3, 6, -79), new THREE.Vector3(0, 42, -112)],
	[0.572, new THREE.Vector3(0.2, 17, -86), alongDir(60)],
	// Сквозь облака (слой y ≈ 44…72)
	[0.6, P0.clone(), alongDir(200)],
	[0.655, alongDir(50), alongDir(260)],
	[0.7, alongDir(110), alongDir(400)],
	// Гиперпрыжок и звезда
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
	const dirLook = useMemo(() => new THREE.Vector3(), []);
	const dirSun = useMemo(() => new THREE.Vector3(), []);
	const dirGlance = useMemo(() => new THREE.Vector3(), []);
	const feel = useControls("камера", {
		handheld: { value: 0.4, min: 0, max: 2, step: 0.05, label: "качка" },
		parallax: {
			value: 0.5,
			min: 0,
			max: 2,
			step: 0.05,
			label: "параллакс мыши",
		},
	});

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
		const ft = filmTime();

		// Вход: за ~0.45 с до первой ноты всё замирает и стягивается в точку,
		// на самой ноте — взрыв лучей (гиперпрыжок стартует с удара)
		const E = shared.music.entry;
		shared.pull = ft < E ? smoothstep(E - 0.45, E - 0.02, ft) : 0;
		shared.boost = ft >= E ? Math.exp(-(ft - E) * 1.8) : 0;
		shared.warp = smoothstep(E, E + 0.5, ft) * (1 - smoothstep(0.87, 0.95, t));

		// Выход: белая вспышка на последнем аккорде и чистый кадр; трек дозвучивает сам
		const L = shared.music.lastChord;
		shared.flash =
			ft >= L ? Math.exp(-(ft - L) * 1.6) : smoothstep(L - 0.08, L, ft);
		shared.clean = ft >= L + 0.12 ? 1 : 0;

		const u = toCurveParam(t);
		posCurve.getPoint(u, tmpPos);
		lookCurve.getPoint(u, tmpLook);

		// «Ты больше чем Солнце и больше далёкой звезды»: взгляд вверх на луну,
		// на «Солнце» — на солнце, с концом строки — обратно на улицу
		const gs = cueTime(shared.cues.glanceStart);
		const gSun = cueTime(shared.cues.glanceSun);
		const gEnd = cueTime(shared.cues.glanceEnd);
		const toMoon = smoothstep(gs, gs + 1.4, ft);
		const toSun = smoothstep(gSun, gSun + 1.6, ft);
		const back = smoothstep(gEnd - 0.2, gEnd + 1.8, ft);
		const glance = toMoon * (1 - back);
		if (glance > 0) {
			const cam = state.camera.position;
			dirLook.copy(tmpLook).sub(cam).normalize();
			dirSun.copy(SUN_POS).sub(cam).normalize();
			// Луна → солнце, затем обратно к направлению сплайна
			dirGlance.copy(MOON_SKY_DIR).lerp(dirSun, toSun).normalize();
			dirLook.lerp(dirGlance, glance).normalize();
			tmpLook.copy(cam).addScaledVector(dirLook, 100);
		}

		// «Ручная камера» в городе и лёгкий параллакс от мыши
		const time = state.clock.elapsedTime;
		const still = 1 - shared.pull; // при «замирании» камера не дышит и не дрожит
		const hand = feel.handheld * (1 - smoothstep(0.56, 0.7, t)) * still;
		tmpPos.x +=
			Math.sin(time * 0.7) * 0.06 * hand +
			state.pointer.x * 0.6 * feel.parallax;
		tmpPos.y +=
			Math.sin(time * 0.9 + 1.3) * 0.05 * hand +
			state.pointer.y * 0.3 * feel.parallax;
		// Дрожь на гиперпрыжке
		const shake =
			shared.warp * (0.25 + audio.bass * 0.6 + shared.boost * 1.5) * still;
		tmpPos.x += (Math.random() - 0.5) * shake;
		tmpPos.y += (Math.random() - 0.5) * shake;

		state.camera.position.lerp(
			tmpPos,
			1 - Math.exp(-dt * 6 * (1 - 0.9 * shared.pull)),
		);
		look.lerp(tmpLook, 1 - Math.exp(-dt * 4));
		state.camera.lookAt(look);

		const cam = state.camera as THREE.PerspectiveCamera;
		// FOV: база + «стягивание в точку» перед входом + взрыв на первой ноте
		// + резкий пинок на сильных долях (сильнее в гиперпрыжке)
		const fov =
			// во время взгляда вверх — чуть «телевиком», чтобы луна и солнце читались
			(50 + shared.warp * 32 + smoothstep(0.92, 1, t) * -8) *
				(1 - 0.6 * shared.pull) *
				(1 - 0.32 * glance) +
			shared.boost * 30 +
			// пинок только в гиперпрыжке — в городе кадр не должен «дрожать» от бочки
			audio.kick * 5 * shared.warp * (1 - shared.clean);
		if (Math.abs(cam.fov - fov) > 0.01) {
			cam.fov = fov;
			cam.updateProjectionMatrix();
		}
	});

	return null;
}
