import { useFrame } from "@react-three/fiber";
import { useControls } from "leva";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { audio } from "../audio";
import { FOG_COLOR, FOG_DENSITY, rng, shared, smoothstep } from "../shared";
import { cueTime, filmTime } from "../timeline";
import { CROSS_CLEAR, CROSS_Z } from "./layout";
import { Street } from "./Street";

/* ───────────────────────── Генерация района ───────────────────────── */

type Building = {
	x: number;
	z: number;
	w: number;
	d: number;
	h: number;
	/** Целые: идут в шейдер как int, а не восстанавливаются из float */
	floors: number;
	seed: number;
};

const FLOOR = 2.8;
const PLINTH = 0.8;

function overlaps(a: Building, b: Building, gap = 0.5) {
	return (
		Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap &&
		Math.abs(a.z - b.z) < (a.d + b.d) / 2 + gap
	);
}

function generateCity(): Building[] {
	const r = rng(1977);
	const out: Building[] = [];
	const rows = [
		{ off: 11, depth: 12, floors: [5, 5, 5, 9], len: [30, 72], gap: [7, 16] },
		{ off: 36, depth: 13, floors: [9, 9, 12], len: [26, 60], gap: [10, 20] },
		{
			off: 64,
			depth: 18,
			floors: [12, 16, 16, 9],
			len: [18, 18],
			gap: [12, 26],
		},
		{
			off: 96,
			depth: 20,
			floors: [16, 16, 22, 9],
			len: [20, 54],
			gap: [14, 30],
		},
		{ off: 135, depth: 22, floors: [9, 16, 22], len: [20, 70], gap: [16, 34] },
	];
	for (const side of [-1, 1]) {
		for (const row of rows) {
			let z = 70 + r() * 10;
			while (z > -330) {
				const len = row.len[0] + r() * (row.len[1] - row.len[0]);
				const floors = row.floors[Math.floor(r() * row.floors.length)];
				const h = floors * FLOOR + PLINTH;
				const x = side * (row.off + row.depth / 2 + r() * 4);
				// Перекрёсток: дом, задевающий поперечную улицу, не ставим —
				// ряд продолжается сразу за ней
				if (z > CROSS_Z - CROSS_CLEAR && z - len < CROSS_Z + CROSS_CLEAR) {
					z = CROSS_Z - CROSS_CLEAR - 2;
					continue;
				}
				out.push({
					x,
					z: z - len / 2,
					w: row.depth,
					d: len,
					h,
					floors,
					seed: Math.floor(r() * 100000),
				});
				z -= len + row.gap[0] + r() * (row.gap[1] - row.gap[0]);
			}
		}
	}
	// Дальние поперечные дома, замыкающие перспективу улицы
	for (let i = 0; i < 6; i++) {
		const floors = [9, 16, 22][Math.floor(r() * 3)];
		const b = {
			x: -60 + i * 26 + r() * 6,
			z: -360 - r() * 40,
			w: 22,
			d: 14,
			h: floors * FLOOR + PLINTH,
			floors,
			seed: Math.floor(r() * 100000),
		};
		// Дома не должны пересекаться: иначе фасады спорят за пиксель (z-fighting)
		if (!out.some((o) => overlaps(o, b))) out.push(b);
	}
	return out;
}

/* ───────────────────────── Панельки ───────────────────────── */

// Раскладка текстуры состояний окон: на дом — блок 4 стороны × 32 колонки × 24 этажа
const WIN_MAX_COLS = 32;
const WIN_MAX_FLOORS = 24;
const WIN_BLOCK_W = WIN_MAX_COLS * 4;
const WIN_PER_ROW = 2;

/** Случайные значения для каждого окна — один раз, с фиксированным seed. */
function makeWindowTexture(count: number) {
	const r = rng(7331);
	const w = WIN_BLOCK_W * WIN_PER_ROW;
	const h = Math.ceil(count / WIN_PER_ROW) * WIN_MAX_FLOORS;
	const data = new Uint8Array(w * h * 4);
	for (let i = 0; i < data.length; i++) data[i] = Math.floor(r() * 256);
	// R — горит ли (сравнивается с «долей горящих»), G — оттенок/ТВ,
	// B — очередь угасания при подъёме, A — «живое» ли окно и его фаза
	const tex = new THREE.DataTexture(
		data,
		w,
		h,
		THREE.RGBAFormat,
		THREE.UnsignedByteType,
	);
	tex.magFilter = THREE.NearestFilter;
	tex.minFilter = THREE.NearestFilter;
	tex.generateMipmaps = false;
	tex.needsUpdate = true;
	return tex;
}

const buildingVert = /* glsl */ `
attribute vec3 aSize;
// Целочисленные данные дома: этажи, окон вдоль z, окон вдоль x, seed
attribute ivec4 aGrid;
varying vec3 vLocal;
varying vec3 vN;
flat varying ivec4 vGrid;
flat varying int vInst;
flat varying vec3 vSize;
varying float vDist;
void main() {
	vInst = gl_InstanceID;
	vGrid = aGrid;
	vLocal = vec3((position.x + 0.5) * aSize.x, position.y * aSize.y, (position.z + 0.5) * aSize.z);
	vN = normal;
	vSize = aSize;
	vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
	vec4 mv = viewMatrix * world;
	vDist = -mv.z;
	gl_Position = projectionMatrix * mv;
}`;

const buildingFrag = /* glsl */ `
uniform float uTime;
uniform float uOff;
uniform float uWinBright;
uniform float uWinShare;
uniform float uAlive;
uniform float uAliveFade;
uniform sampler2D uWinTex;
// «Рана»: одно окно (дом, сторона, колонка, этаж) светится тёплым красным
uniform ivec4 uWound;
uniform float uWoundAmt;
uniform float uWoundPulse;
uniform vec3 uFog;
uniform float uFogDensity;
varying vec3 vLocal;
varying vec3 vN;
flat varying ivec4 vGrid;
flat varying int vInst;
flat varying vec3 vSize;
varying float vDist;

// Целочисленный хеш: одинаковый результат на любой видеокарте
float ihash(int a, int b) {
	uint h = uint(a) * 747796405u + uint(b) * 2891336453u + 12345u;
	h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
	h = (h >> 22u) ^ h;
	return float(h & 0xffffu) / 65535.0;
}

// Цвет фасада в точке q (в единицах «ячейка окна»): стена, швы, окно и его состояние
vec3 facade(vec2 q, int cols, int floors, vec3 concrete, int seed, int inst, int face, vec2 aa) {
	vec2 cell = floor(q);
	ivec2 ci = ivec2(cell);
	vec2 f = fract(q);
	// Швы между панелями и подтёки
	float seam = smoothstep(0.0, 0.025, f.x) * smoothstep(0.0, 0.025, 1.0 - f.x)
		* smoothstep(0.0, 0.035, f.y) * smoothstep(0.0, 0.035, 1.0 - f.y);
	vec3 col = concrete * (0.72 + 0.28 * seam) * (0.85 + 0.15 * ihash(ci.x, seed));
	// Сравнения — целочисленные: этажи и колонки приходят как int
	bool inside = q.y >= 0.0 && q.x >= 0.0 && ci.y < floors && ci.x < cols;
	if (!inside) return col;

	float wx = smoothstep(0.22 - aa.x, 0.22 + aa.x, f.x) * (1.0 - smoothstep(0.78 - aa.x, 0.78 + aa.x, f.x));
	float wy = smoothstep(0.3 - aa.y, 0.3 + aa.y, f.y) * (1.0 - smoothstep(0.8 - aa.y, 0.8 + aa.y, f.y));

	// Состояние окна — из текстуры, сгенерированной один раз в JS (seed).
	// Целые индексы → точный тексель, без вычислений с плавающей точкой.
	ivec2 tc = ivec2(
		(inst % ${WIN_PER_ROW}) * ${WIN_BLOCK_W} + face * ${WIN_MAX_COLS} + ci.x,
		(inst / ${WIN_PER_ROW}) * ${WIN_MAX_FLOORS} + ci.y);
	vec4 wd = texelFetch(uWinTex, tc, 0);
	float awake = step(uOff, wd.b); // окна гаснут по очереди при подъёме
	float lit = step(wd.r, uWinShare) * awake;
	// «Живые» окна: раз в 6–20 с плавно включаются и выключаются
	if (wd.a < uAlive) {
		float period = 6.0 + 14.0 * fract(wd.a * 37.0 + wd.g * 5.0);
		float c = fract(uTime / period + fract(wd.a * 91.0));
		float fade = uAliveFade / period;
		lit = smoothstep(0.0, fade, c) * (1.0 - smoothstep(0.5, 0.5 + fade, c)) * awake;
	}
	vec3 light = mix(vec3(1.0, 0.55, 0.22), vec3(1.0, 0.76, 0.45), wd.g) * (0.5 + 0.22 * wd.g);
	if (wd.g > 0.86) light = vec3(0.35, 0.5, 0.9) * 0.5; // свет телевизора, ровный
	float curtain = 0.8 + 0.2 * sin(f.x * 18.0 + wd.b * 30.0);
	vec3 glass = vec3(0.012, 0.016, 0.026) + vec3(0.025, 0.035, 0.055) * (1.0 - f.y);
	vec3 winCol = mix(glass, light * curtain * uWinBright, lit);
	if (uWoundAmt > 0.0 && ivec4(inst, face, ci.x, ci.y) == uWound) {
		// Пульс едва заметный
		// Не слишком ярко: тонмаппинг уводит яркий красный в розовый
		vec3 wound = vec3(1.0, 0.1, 0.04) * (1.15 + 0.35 * uWoundPulse) * curtain;
		winCol = mix(winCol, wound, uWoundAmt);
	}
	return mix(col, winCol, wx * wy);
}

void main() {
	int seed = vGrid.w;
	int inst = vInst;
	vec3 n = normalize(vN);
	float moon = 0.3 + 0.7 * max(dot(n, normalize(vec3(-0.5, 0.55, -0.6))), 0.0);
	vec3 concrete = vec3(0.05, 0.055, 0.068) * moon;
	concrete *= 0.65 + 0.35 * smoothstep(0.0, vSize.y, vLocal.y);
	vec3 col;

	if (n.y > 0.5) {
		col = concrete * 0.5;
	} else if (n.y < -0.5) {
		col = vec3(0.0);
	} else {
		bool alongZ = abs(n.x) > 0.5;
		float u = alongZ ? vLocal.z : vLocal.x;
		float faceLen = alongZ ? vSize.z : vSize.x;
		int face = alongZ ? (n.x > 0.0 ? 0 : 1) : (n.z > 0.0 ? 2 : 3);
		float v = vLocal.y - ${PLINTH.toFixed(2)};
		vec2 cs = vec2(3.0, ${FLOOR.toFixed(2)});
		// Этажи и число окон — целые из атрибута, не вычисляются из float
		// (раньше floor() давал то N, то N−1, и окна верхнего этажа мелькали)
		int floors = vGrid.x;
		int cols = alongZ ? vGrid.y : vGrid.z;
		float pad = (faceLen - float(cols) * cs.x) * 0.5;
		vec2 q = vec2(u - pad, v) / cs;

		// Суперсэмплинг фасада: 4 точки внутри пикселя (повёрнутая сетка).
		// Мелкое окно при сдвиге камеры смещается плавно, а не «прыгает»
		// между пикселями — это и было мерцание дальних окон.
		vec2 dx = dFdx(q);
		vec2 dy = dFdy(q);
		vec2 fw = abs(dx) + abs(dy);
		vec2 aa = max(fw * 0.5, vec2(1e-4));
		col = (
			facade(q + dx * -0.125 + dy * -0.375, cols, floors, concrete, seed, inst, face, aa) +
			facade(q + dx * 0.375 + dy * -0.125, cols, floors, concrete, seed, inst, face, aa) +
			facade(q + dx * 0.125 + dy * 0.375, cols, floors, concrete, seed, inst, face, aa) +
			facade(q + dx * -0.375 + dy * 0.125, cols, floors, concrete, seed, inst, face, aa)
		) * 0.25;

		// Совсем крошечные окна (меньше ~1.5 пикселя) — средним цветом фасада
		bool insideFacade = q.y >= 0.0 && q.x >= 0.0 && q.y < float(floors) && q.x < float(cols);
		vec3 glassAvg = vec3(0.02, 0.026, 0.04);
		vec3 avgWin = mix(glassAvg, vec3(1.0, 0.65, 0.32) * 0.6 * uWinBright, uWinShare * (1.0 - uOff));
		vec3 avg = mix(concrete * 0.86, avgWin, insideFacade ? 0.28 : 0.0);
		col = mix(col, avg, smoothstep(0.6, 1.2, max(fw.x, fw.y)));
	}

	float fog = 1.0 - exp(-vDist * uFogDensity);
	col = mix(col, uFog, clamp(fog, 0.0, 1.0));
	gl_FragColor = vec4(col, 1.0);
}`;

/** Точки кадра (NDC), через которые ищем окно для «раны»: сбоку, на уровне глаз и выше */
const WOUND_PROBES: [number, number][] = [
	[0.45, 0.22],
	[-0.45, 0.22],
	[0.55, 0.4],
	[-0.55, 0.4],
	[0.32, 0.08],
	[-0.32, 0.08],
	[0.65, 0.1],
	[-0.65, 0.1],
];

/**
 * Луч из камеры через точку кадра → дом и ячейка окна, в которую он попал.
 * Та же арифметика, что в шейдере, но на целых: сторона, колонка, этаж.
 */
function pickWoundWindow(
	mesh: THREE.InstancedMesh,
	camera: THREE.Camera,
	city: Building[],
): [number, number, number, number] | null {
	const ray = new THREE.Raycaster();
	const ndc = new THREE.Vector2();
	for (const [x, y] of WOUND_PROBES) {
		ray.setFromCamera(ndc.set(x, y), camera);
		const hit = ray.intersectObject(mesh, false)[0];
		if (!hit || hit.instanceId === undefined || !hit.face || hit.distance > 90)
			continue;
		const n = hit.face.normal;
		if (Math.abs(n.y) > 0.5) continue; // крыша — не окно
		const b = city[hit.instanceId];
		const alongZ = Math.abs(n.x) > 0.5;
		const face = alongZ ? (n.x > 0 ? 0 : 1) : n.z > 0 ? 2 : 3;
		const faceLen = alongZ ? b.d : b.w;
		const cols = Math.floor(faceLen / 3);
		const pad = (faceLen - cols * 3) / 2;
		const u = alongZ
			? hit.point.z - b.z + b.d / 2
			: hit.point.x - b.x + b.w / 2;
		const col = Math.floor((u - pad) / 3);
		const floor = Math.floor((hit.point.y - PLINTH) / FLOOR);
		if (col < 0 || col >= cols || floor < 0 || floor >= b.floors) continue;
		return [hit.instanceId, face, col, floor];
	}
	return null;
}

function Buildings({ city }: { city: Building[] }) {
	const mesh = useRef<THREE.InstancedMesh>(null);
	const w = useControls("окна", {
		brightness: { value: 1, min: 0, max: 2.5, step: 0.01, label: "яркость" },
		share: { value: 0.34, min: 0, max: 1, step: 0.01, label: "доля горящих" },
		fadeOut: { value: 0.9, min: 0, max: 1, step: 0.01, label: "гаснут к небу" },
		alive: { value: 0.06, min: 0, max: 0.5, step: 0.01, label: "доля «живых»" },
		aliveFade: {
			value: 1.5,
			min: 0.2,
			max: 4,
			step: 0.1,
			label: "плавность, с",
		},
	});
	const cue = useControls("по тексту", {
		wound: { value: 1, min: 0, max: 2, step: 0.01, label: "«рана»: окно" },
		woundPulse: {
			value: 1,
			min: 0,
			max: 3,
			step: 0.05,
			label: "«рана»: пульс",
		},
	});
	const winTex = useMemo(() => makeWindowTexture(city.length), [city]);
	// Выбранное «раненое» окно: [дом, сторона, колонка, этаж]; null — ещё не выбрано
	const wound = useRef<[number, number, number, number] | null>(null);
	const pulse = useRef(0);
	useEffect(() => () => winTex.dispose(), [winTex]);

	const geometry = useMemo(() => {
		const g = new THREE.BoxGeometry(1, 1, 1);
		g.translate(0, 0.5, 0);
		const size = new Float32Array(city.length * 3);
		const grid = new Int32Array(city.length * 4);
		city.forEach((b, i) => {
			size.set([b.w, b.h, b.d], i * 3);
			// Целые считаются один раз здесь: этажи, окон вдоль z (длина d),
			// окон вдоль x (ширина w), seed
			grid.set(
				[b.floors, Math.floor(b.d / 3), Math.floor(b.w / 3), b.seed],
				i * 4,
			);
		});
		g.setAttribute("aSize", new THREE.InstancedBufferAttribute(size, 3));
		const gridAttr = new THREE.InstancedBufferAttribute(grid, 4);
		gridAttr.gpuType = THREE.IntType; // в шейдер — как ivec4, без перевода во float
		g.setAttribute("aGrid", gridAttr);
		return g;
	}, [city]);

	useLayoutEffect(() => {
		const m = new THREE.Matrix4();
		city.forEach((b, i) => {
			m.makeScale(b.w, b.h, b.d).setPosition(b.x, 0, b.z);
			mesh.current?.setMatrixAt(i, m);
		});
		if (mesh.current) {
			mesh.current.instanceMatrix.needsUpdate = true;
			mesh.current.computeBoundingSphere();
		}
	}, [city]);

	const uniforms = useMemo(
		() => ({
			uTime: { value: 0 },
			uOff: { value: 0 },
			uWinBright: { value: 1 },
			uWinShare: { value: 0.34 },
			uAlive: { value: 0.06 },
			uAliveFade: { value: 1.5 },
			uWinTex: { value: winTex },
			uWound: { value: new Int32Array([-1, -1, -1, -1]) },
			uWoundAmt: { value: 0 },
			uWoundPulse: { value: 0 },
			uFog: { value: FOG_COLOR },
			uFogDensity: { value: FOG_DENSITY },
		}),
		[winTex],
	);

	useFrame(({ clock, camera }, dt) => {
		uniforms.uTime.value = clock.elapsedTime;

		// «рана»: на слове загорается одно окно из тех, что сейчас в кадре
		const ft = filmTime();
		const start = cueTime(shared.cues.wound);
		if (ft < start) wound.current = null; // отмотали назад — до слова окна нет
		// Горит до конца подъёма и гаснет последним, когда остальные уже потухли
		const amt =
			smoothstep(start, start + 1.5, ft) *
			(1 - smoothstep(0.63, 0.7, shared.progress));
		if (amt > 0 && !wound.current && mesh.current) {
			wound.current = pickWoundWindow(mesh.current, camera, city);
			if (wound.current) uniforms.uWound.value.set(wound.current);
		}
		// Пульс в такт: сглаженный бас; без звука — медленное «дыхание»
		const beat = audio.playing
			? audio.bass
			: 0.5 + 0.5 * Math.sin(clock.elapsedTime * 2.2);
		pulse.current += (beat - pulse.current) * Math.min(1, dt * 6);
		uniforms.uWoundAmt.value = wound.current ? amt * cue.wound : 0;
		uniforms.uWoundPulse.value = pulse.current * cue.woundPulse;

		uniforms.uAlive.value = w.alive;
		uniforms.uAliveFade.value = w.aliveFade;
		// Дома замолкают: окна гаснут по мере того, как мы поднимаемся
		// «Мир потушит свет»: окна гаснут на этих словах и дальше, пока поднимаемся
		uniforms.uOff.value = w.fadeOut * smoothstep(0.51, 0.63, shared.progress);
		uniforms.uWinBright.value = w.brightness;
		uniforms.uWinShare.value = w.share;
	});

	return (
		<instancedMesh
			ref={mesh}
			args={[geometry, undefined, city.length]}
			frustumCulled={false}
		>
			<shaderMaterial
				args={[
					{
						vertexShader: buildingVert,
						fragmentShader: buildingFrag,
						uniforms: uniforms,
					},
				]}
			/>
		</instancedMesh>
	);
}

/* ───────────────────────── Антенны на крышах ───────────────────────── */

function Antennas({ city }: { city: Building[] }) {
	const geometry = useMemo(() => {
		const r = rng(5);
		const pts: number[] = [];
		for (const b of city) {
			const count = r() < 0.65 ? 1 + Math.floor(r() * 4) : 0;
			for (let i = 0; i < count; i++) {
				const x = b.x + (r() - 0.5) * b.w * 0.8;
				const z = b.z + (r() - 0.5) * b.d * 0.85;
				const h = 1.5 + r() * 3;
				const y0 = b.h;
				pts.push(x, y0, z, x, y0 + h, z);
				const bars = 1 + Math.floor(r() * 3);
				const ang = r() * Math.PI;
				for (let j = 0; j < bars; j++) {
					const y = y0 + h * (0.55 + j * 0.15);
					const l = 0.5 + r() * 0.9;
					const dx = Math.cos(ang) * l;
					const dz = Math.sin(ang) * l;
					pts.push(x - dx, y, z - dz, x + dx, y, z + dz);
				}
			}
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
		return g;
	}, [city]);

	return (
		<lineSegments geometry={geometry}>
			<lineBasicMaterial color="#1a1d26" />
		</lineSegments>
	);
}

/* ───────────────────────── Телебашня вдали ───────────────────────── */

function Tower() {
	const geometry = useMemo(() => {
		const pts: number[] = [];
		const H = 190;
		const legs = 4;
		const base = 14;
		const top = 2;
		const corner = (y: number, k: number) => {
			const w = base + (top - base) * (y / H);
			const a = (k / legs) * Math.PI * 2 + Math.PI / 4;
			return [Math.cos(a) * w, y, Math.sin(a) * w];
		};
		const steps = 16;
		for (let s = 0; s < steps; s++) {
			const y0 = (s / steps) * H;
			const y1 = ((s + 1) / steps) * H;
			for (let k = 0; k < legs; k++) {
				pts.push(...corner(y0, k), ...corner(y1, k));
				pts.push(...corner(y0, k), ...corner(y1, (k + 1) % legs));
				pts.push(...corner(y1, k), ...corner(y1, (k + 1) % legs));
			}
		}
		pts.push(0, H, 0, 0, H + 40, 0);
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
		return g;
	}, []);

	const lights = useMemo(
		() => new THREE.MeshBasicMaterial({ fog: false, toneMapped: false }),
		[],
	);
	useFrame(({ clock }) => {
		// Огни видно сквозь туман, но в небе им делать нечего
		const fade = 1 - smoothstep(0.56, 0.62, shared.progress);
		const on = (Math.sin(clock.elapsedTime * 2.4) > 0.2 ? 1 : 0.08) * fade;
		lights.color.setRGB(6 * on, 0.25 * on, 0.15 * on);
	});

	return (
		<group position={[-150, 0, -330]}>
			<lineSegments geometry={geometry}>
				<lineBasicMaterial color="#141823" />
			</lineSegments>
			{[60, 120, 190, 230].map((y) => (
				<mesh key={y} position={[0, y, 0]} material={lights}>
					<sphereGeometry args={[1.3, 8, 8]} />
				</mesh>
			))}
		</group>
	);
}

/* ───────────────────────── Снег ───────────────────────── */

const snowVert = /* glsl */ `
uniform float uTime;
uniform float uFall;
uniform float uPixelRatio;
attribute float aSeed;
varying float vSeed;
void main() {
	vec3 p = position;
	// uFall — накопленное «время падения»: скорость меняется без рывков
	p.y = mod(p.y - uFall * (0.8 + aSeed * 1.4), 45.0);
	p.x += sin(uTime * 0.6 + aSeed * 40.0) * 0.8;
	p.z += cos(uTime * 0.4 + aSeed * 23.0) * 0.6;
	vec4 mv = modelViewMatrix * vec4(p, 1.0);
	// Снежинка у самого объектива не раздувается в «шар»
	gl_PointSize = min((2.0 + aSeed * 4.0) * (12.0 / max(-mv.z, 1.0)), 7.0) * uPixelRatio;
	gl_Position = projectionMatrix * mv;
	vSeed = aSeed;
}`;

const snowFrag = /* glsl */ `
uniform float uOpacity;
varying float vSeed;
void main() {
	float d = length(gl_PointCoord - 0.5);
	float a = smoothstep(0.5, 0.1, d) * uOpacity * (0.4 + 0.6 * vSeed);
	gl_FragColor = vec4(vec3(0.85, 0.9, 1.0), a);
}`;

const SNOW_MAX = 14000;

function Snow({ count = SNOW_MAX }) {
	const snow = useControls("снег", {
		density: { value: 0.4, min: 0, max: 1, step: 0.01, label: "плотность" },
		speed: {
			value: 0.6,
			min: 0,
			max: 3,
			step: 0.01,
			label: "скорость падения",
		},
	});
	const geometry = useMemo(() => {
		const r = rng(31);
		const pos = new Float32Array(count * 3);
		const seed = new Float32Array(count);
		for (let i = 0; i < count; i++) {
			pos.set([(r() - 0.5) * 70, r() * 45, 60 - r() * 200], i * 3);
			seed[i] = r();
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
		g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
		return g;
	}, [count]);

	const uniforms = useMemo(
		() => ({
			uTime: { value: 0 },
			uFall: { value: 0 },
			uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
			uOpacity: { value: 1 },
		}),
		[],
	);

	useFrame(({ clock, gl }, dt) => {
		uniforms.uTime.value = clock.elapsedTime;
		uniforms.uFall.value += dt * snow.speed;
		uniforms.uPixelRatio.value = gl.getPixelRatio();
		geometry.setDrawRange(0, Math.floor(count * snow.density));
		uniforms.uOpacity.value =
			0.9 * (1 - smoothstep(0.57, 0.64, shared.progress));
	});

	return (
		<points geometry={geometry} frustumCulled={false}>
			<shaderMaterial
				args={[
					{
						vertexShader: snowVert,
						fragmentShader: snowFrag,
						uniforms: uniforms,
					},
				]}
				transparent
				depthWrite={false}
			/>
		</points>
	);
}

export function City() {
	const city = useMemo(() => generateCity(), []);
	return (
		<group>
			<Buildings city={city} />
			<Antennas city={city} />
			<Street />
			<Tower />
			<Snow />
		</group>
	);
}
