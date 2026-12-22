import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { audio } from "../audio";
import { FOG_COLOR, FOG_DENSITY, rng, shared, smoothstep } from "../shared";

/* ───────────────────────── Генерация района ───────────────────────── */

type Building = {
	x: number;
	z: number;
	w: number;
	d: number;
	h: number;
	seed: number;
};

const FLOOR = 2.8;
const PLINTH = 0.8;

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
				out.push({
					x,
					z: z - len / 2,
					w: row.depth,
					d: len,
					h,
					seed: r() * 100,
				});
				z -= len + row.gap[0] + r() * (row.gap[1] - row.gap[0]);
			}
		}
	}
	// Дальние поперечные дома, замыкающие перспективу улицы
	for (let i = 0; i < 6; i++) {
		const floors = [9, 16, 22][Math.floor(r() * 3)];
		out.push({
			x: -60 + i * 26 + r() * 6,
			z: -360 - r() * 40,
			w: 22,
			d: 14,
			h: floors * FLOOR + PLINTH,
			seed: r() * 100,
		});
	}
	return out;
}

/* ───────────────────────── Панельки ───────────────────────── */

const buildingVert = /* glsl */ `
attribute vec3 aSize;
attribute float aSeed;
varying vec3 vLocal;
varying vec3 vN;
varying float vSeed;
varying vec3 vSize;
varying float vDist;
void main() {
	vLocal = vec3((position.x + 0.5) * aSize.x, position.y * aSize.y, (position.z + 0.5) * aSize.z);
	vN = normal;
	vSeed = aSeed;
	vSize = aSize;
	vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
	vec4 mv = viewMatrix * world;
	vDist = -mv.z;
	gl_Position = projectionMatrix * mv;
}`;

const buildingFrag = /* glsl */ `
uniform float uTime;
uniform float uOff;
uniform float uLevel;
uniform vec3 uFog;
uniform float uFogDensity;
varying vec3 vLocal;
varying vec3 vN;
varying float vSeed;
varying vec3 vSize;
varying float vDist;

float hash(vec3 p) {
	p = fract(p * 0.3183099 + 0.1);
	p *= 17.0;
	return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

void main() {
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
		float faceId = alongZ ? (n.x > 0.0 ? 1.0 : 2.0) : (n.z > 0.0 ? 3.0 : 4.0);
		float v = vLocal.y - ${PLINTH.toFixed(2)};
		vec2 cs = vec2(3.0, ${FLOOR.toFixed(2)});
		float cols = floor(faceLen / cs.x);
		float pad = (faceLen - cols * cs.x) * 0.5;
		vec2 q = vec2(u - pad, v) / cs;
		vec2 cell = floor(q);
		vec2 f = fract(q);

		// Швы между панелями
		float seam = smoothstep(0.0, 0.025, f.x) * smoothstep(0.0, 0.025, 1.0 - f.x)
			* smoothstep(0.0, 0.035, f.y) * smoothstep(0.0, 0.035, 1.0 - f.y);
		col = concrete * (0.72 + 0.28 * seam);
		// Подтёки
		col *= 0.85 + 0.15 * hash(vec3(cell.x, 0.0, vSeed));

		float floors = floor((vSize.y - ${PLINTH.toFixed(2)}) / cs.y);
		bool inside = v > 0.0 && cell.y < floors && cell.x >= 0.0 && cell.x < cols;
		float win = step(0.22, f.x) * step(f.x, 0.78) * step(0.3, f.y) * step(f.y, 0.8);

		if (inside && win > 0.5) {
			vec3 id = vec3(cell, vSeed * 9.17 + faceId * 13.1);
			float h1 = hash(id);
			float h2 = hash(id + 7.31);
			float h3 = hash(id + 19.7);
			float lit = step(h1, 0.34) * step(uOff, h2);
			vec3 light = mix(vec3(1.0, 0.5, 0.18), vec3(1.0, 0.76, 0.42), h3);
			float inten = 1.3 + h3 * 1.1;
			if (h3 > 0.86) {
				// Голубой свет телевизора
				light = vec3(0.35, 0.55, 1.0);
				inten = 1.3 * (0.6 + 0.4 * sin(uTime * 9.0 + h1 * 60.0) * sin(uTime * 3.7 + h2 * 20.0));
			}
			float curtain = 0.7 + 0.3 * sin(f.x * 18.0 + h2 * 30.0);
			vec3 glass = vec3(0.012, 0.016, 0.026) + vec3(0.025, 0.035, 0.055) * (1.0 - f.y);
			col = mix(glass, light * inten * curtain * (1.0 + uLevel * 0.7), lit);
		}
	}

	float fog = 1.0 - exp(-vDist * uFogDensity);
	col = mix(col, uFog, clamp(fog, 0.0, 1.0));
	gl_FragColor = vec4(col, 1.0);
}`;

function Buildings({ city }: { city: Building[] }) {
	const mesh = useRef<THREE.InstancedMesh>(null);

	const geometry = useMemo(() => {
		const g = new THREE.BoxGeometry(1, 1, 1);
		g.translate(0, 0.5, 0);
		const size = new Float32Array(city.length * 3);
		const seed = new Float32Array(city.length);
		city.forEach((b, i) => {
			size.set([b.w, b.h, b.d], i * 3);
			seed[i] = b.seed;
		});
		g.setAttribute("aSize", new THREE.InstancedBufferAttribute(size, 3));
		g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seed, 1));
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
			uLevel: { value: 0 },
			uFog: { value: FOG_COLOR },
			uFogDensity: { value: FOG_DENSITY },
		}),
		[],
	);

	useFrame(({ clock }) => {
		uniforms.uTime.value = clock.elapsedTime;
		uniforms.uLevel.value = audio.level;
		// Дома замолкают: окна гаснут по мере того, как мы поднимаемся
		uniforms.uOff.value = 0.9 * smoothstep(0.28, 0.66, shared.progress);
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

/* ───────────────────────── Улица и фонари ───────────────────────── */

const LAMP_X = 6.3;
const LAMP_Z0 = 60;
const LAMP_STEP = 18;
const LAMP_COUNT = 18;

const groundVert = /* glsl */ `
varying vec3 vWorld;
varying float vDist;
void main() {
	vec4 world = modelMatrix * vec4(position, 1.0);
	vWorld = world.xyz;
	vec4 mv = viewMatrix * world;
	vDist = -mv.z;
	gl_Position = projectionMatrix * mv;
}`;

const groundFrag = /* glsl */ `
uniform vec3 uFog;
uniform float uFogDensity;
uniform float uLamp;
varying vec3 vWorld;
varying float vDist;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
	vec2 p = vWorld.xz;
	vec3 col = vec3(0.016, 0.018, 0.024);
	float road = step(abs(p.x), 7.0);
	col = mix(col * 1.5, col, road);
	col *= 0.8 + 0.2 * hash(floor(p * 4.0));
	// Разметка
	float dash = step(abs(p.x), 0.1) * step(0.5, fract(p.y / 6.0));
	col += vec3(0.05) * dash;
	// Пятна света от фонарей
	float off = p.x > 0.0 ? ${(LAMP_STEP / 2).toFixed(1)} : 0.0;
	float lz = p.y - ${LAMP_Z0.toFixed(1)} - off;
	float k = clamp(floor(-lz / ${LAMP_STEP.toFixed(1)} + 0.5), 0.0, ${(LAMP_COUNT - 1).toFixed(1)});
	float dz = lz + k * ${LAMP_STEP.toFixed(1)};
	float dx = abs(p.x) - ${LAMP_X.toFixed(1)};
	float pool = exp(-(dx * dx + dz * dz) / 14.0);
	col += vec3(1.0, 0.45, 0.12) * pool * 0.22 * uLamp;
	float fog = 1.0 - exp(-vDist * uFogDensity);
	col = mix(col, uFog, clamp(fog, 0.0, 1.0));
	gl_FragColor = vec4(col, 1.0);
}`;

function Street() {
	const poles = useRef<THREE.InstancedMesh>(null);
	const heads = useRef<THREE.InstancedMesh>(null);
	const headMat = useRef<THREE.MeshBasicMaterial>(null);
	const n = LAMP_COUNT * 2;

	useLayoutEffect(() => {
		const m = new THREE.Matrix4();
		let i = 0;
		for (const side of [-1, 1]) {
			for (let k = 0; k < LAMP_COUNT; k++) {
				const z = LAMP_Z0 - k * LAMP_STEP + (side > 0 ? LAMP_STEP / 2 : 0);
				m.makeTranslation(side * 7.4, 3.6, z);
				poles.current?.setMatrixAt(i, m);
				m.makeTranslation(side * LAMP_X, 7.1, z);
				heads.current?.setMatrixAt(i, m);
				i++;
			}
		}
		for (const ref of [poles, heads]) {
			if (ref.current) {
				ref.current.instanceMatrix.needsUpdate = true;
				ref.current.computeBoundingSphere();
			}
		}
	}, []);

	const uniforms = useMemo(
		() => ({
			uFog: { value: FOG_COLOR },
			uFogDensity: { value: FOG_DENSITY },
			uLamp: { value: 1 },
		}),
		[],
	);

	useFrame(({ clock }) => {
		// Фонари чуть мерцают
		const flicker =
			0.92 +
			0.08 * Math.sin(clock.elapsedTime * 31) * Math.sin(clock.elapsedTime * 7);
		uniforms.uLamp.value = flicker;
		headMat.current?.color.setRGB(5 * flicker, 2.2 * flicker, 0.7 * flicker);
	});

	return (
		<group>
			<mesh rotation-x={-Math.PI / 2} position={[0, 0, -100]}>
				<planeGeometry args={[1400, 1400]} />
				<shaderMaterial
					args={[
						{
							vertexShader: groundVert,
							fragmentShader: groundFrag,
							uniforms: uniforms,
						},
					]}
				/>
			</mesh>
			<instancedMesh ref={poles} args={[undefined, undefined, n]}>
				<boxGeometry args={[0.18, 7.2, 0.18]} />
				<meshBasicMaterial color="#0b0c10" />
			</instancedMesh>
			<instancedMesh ref={heads} args={[undefined, undefined, n]}>
				<boxGeometry args={[2.4, 0.18, 0.5]} />
				<meshBasicMaterial ref={headMat} toneMapped={false} />
			</instancedMesh>
		</group>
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
		const fade = 1 - smoothstep(0.42, 0.54, shared.progress);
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
uniform float uPixelRatio;
attribute float aSeed;
varying float vSeed;
void main() {
	vec3 p = position;
	p.y = mod(p.y - uTime * (0.8 + aSeed * 1.4), 45.0);
	p.x += sin(uTime * 0.6 + aSeed * 40.0) * 0.8;
	p.z += cos(uTime * 0.4 + aSeed * 23.0) * 0.6;
	vec4 mv = modelViewMatrix * vec4(p, 1.0);
	gl_PointSize = (2.0 + aSeed * 4.0) * uPixelRatio * (12.0 / max(-mv.z, 1.0));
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

function Snow({ count = 5000 }) {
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
			uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
			uOpacity: { value: 1 },
		}),
		[],
	);

	useFrame(({ clock }) => {
		uniforms.uTime.value = clock.elapsedTime;
		uniforms.uOpacity.value =
			0.9 * (1 - smoothstep(0.5, 0.66, shared.progress));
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
