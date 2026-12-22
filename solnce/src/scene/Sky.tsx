import { Billboard } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { audio } from "../audio";
import {
	AXIS_U,
	AXIS_V,
	alongDir,
	DIR,
	P0,
	rng,
	shared,
	smoothstep,
} from "../shared";

/* ───────────────────────── Звёздный купол ───────────────────────── */

const starVert = /* glsl */ `
uniform float uTime;
uniform float uPixelRatio;
uniform float uBass;
uniform float uBright;
attribute float aSize;
attribute float aSeed;
attribute vec3 aColor;
varying vec3 vColor;
varying float vAlpha;
void main() {
	vec4 mv = modelViewMatrix * vec4(position, 1.0);
	float tw = 0.55 + 0.45 * sin(uTime * (0.5 + aSeed * 2.5) + aSeed * 80.0);
	float pulse = 1.0 + uBass * 1.2 * step(0.9, aSeed);
	gl_PointSize = aSize * uPixelRatio * (0.75 + 0.5 * tw) * pulse;
	gl_Position = projectionMatrix * mv;
	vColor = aColor;
	vAlpha = (0.35 + 0.65 * tw) * uBright;
}`;

const starFrag = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
	float d = length(gl_PointCoord - 0.5);
	float a = smoothstep(0.5, 0.0, d);
	a *= a;
	float core = smoothstep(0.14, 0.0, d);
	gl_FragColor = vec4(vColor * (a + core * 2.0), a * vAlpha);
}`;

function StarDome({ count = 7000, radius = 1000 }) {
	const group = useRef<THREE.Group>(null);
	const mat = useRef<THREE.ShaderMaterial>(null);

	const geometry = useMemo(() => {
		const r = rng(42);
		const pos = new Float32Array(count * 3);
		const size = new Float32Array(count);
		const seed = new Float32Array(count);
		const color = new Float32Array(count * 3);
		// Плоскость «Млечного пути»
		const bandN = new THREE.Vector3(0.35, 0.25, 1).normalize();
		const bandA = new THREE.Vector3(1, 0, -0.35).normalize();
		const bandB = new THREE.Vector3().crossVectors(bandN, bandA).normalize();
		const v = new THREE.Vector3();
		const c = new THREE.Color();
		for (let i = 0; i < count; i++) {
			if (r() < 0.45) {
				const ang = r() * Math.PI * 2;
				const g = (r() + r() + r() - 1.5) * 0.18;
				v.copy(bandA)
					.multiplyScalar(Math.cos(ang))
					.addScaledVector(bandB, Math.sin(ang))
					.addScaledVector(bandN, g)
					.normalize();
			} else {
				const u = r() * 2 - 1;
				const th = r() * Math.PI * 2;
				const s = Math.sqrt(1 - u * u);
				v.set(s * Math.cos(th), u, s * Math.sin(th));
			}
			v.multiplyScalar(radius);
			pos.set([v.x, v.y, v.z], i * 3);
			const big = r();
			size[i] =
				big > 0.985 ? 5 + r() * 4 : big > 0.9 ? 2.6 + r() * 2 : 1 + r() * 1.6;
			seed[i] = r();
			// Температура: от холодного голубого до тёплого
			const t = r();
			if (t < 0.6) c.setRGB(0.8, 0.88, 1.0);
			else if (t < 0.85) c.setRGB(1.0, 1.0, 1.0);
			else c.setRGB(1.0, 0.82, 0.62);
			color.set([c.r, c.g, c.b], i * 3);
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
		g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
		g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
		g.setAttribute("aColor", new THREE.BufferAttribute(color, 3));
		return g;
	}, [count, radius]);

	const uniforms = useMemo(
		() => ({
			uTime: { value: 0 },
			uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
			uBass: { value: 0 },
			uBright: { value: 0.5 },
		}),
		[],
	);

	useFrame(({ camera, clock }) => {
		group.current?.position.copy(camera.position);
		uniforms.uTime.value = clock.elapsedTime;
		uniforms.uBass.value = audio.bass;
		// Над городом засветка мешает — звёзды разгораются по мере подъёма
		uniforms.uBright.value =
			0.45 + 0.55 * smoothstep(0.3, 0.65, shared.progress);
		if (group.current) group.current.rotation.y = clock.elapsedTime * 0.004;
	});

	return (
		<group ref={group}>
			<points geometry={geometry} frustumCulled={false}>
				<shaderMaterial
					ref={mat}
					args={[
						{
							vertexShader: starVert,
							fragmentShader: starFrag,
							uniforms: uniforms,
						},
					]}
					transparent
					depthWrite={false}
					blending={THREE.AdditiveBlending}
				/>
			</points>
		</group>
	);
}

/* ───────────────────────── Гиперпрыжок ───────────────────────── */

// Каждая полоса — квад, вытянутый вдоль DIR и развёрнутый к камере.
const warpVert = /* glsl */ `
uniform float uWarp;
uniform vec3 uDir;
uniform float uHigh;
attribute vec3 aBase;
attribute float aSeed;
varying vec2 vUv;
varying float vSeed;
void main() {
	float len = uWarp * (25.0 + aSeed * 220.0) * (1.0 + uHigh * 0.8);
	vec3 along = aBase - uDir * len * uv.y;
	vec3 side = normalize(cross(uDir, cameraPosition - along));
	// Не тоньше ~2 пикселей на любом расстоянии
	float dist = length(cameraPosition - along);
	float width = (0.15 + aSeed * 0.4 + dist * 0.006) * (0.3 + 0.7 * uWarp);
	vec3 p = along + side * (uv.x - 0.5) * width;
	vUv = uv;
	vSeed = aSeed;
	gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const warpFrag = /* glsl */ `
uniform float uWarp;
varying vec2 vUv;
varying float vSeed;
void main() {
	vec3 col = mix(vec3(0.72, 0.84, 1.0), vec3(1.0, 0.9, 0.78), step(0.85, vSeed));
	float across = 1.0 - abs(vUv.x - 0.5) * 2.0;
	float a = uWarp * pow(1.0 - vUv.y, 1.5) * across * (0.35 + 0.65 * vSeed);
	gl_FragColor = vec4(col * 1.1, a * 0.7);
}`;

function Warp({ count = 1500 }) {
	const geometry = useMemo(() => {
		const r = rng(9);
		const g = new THREE.PlaneGeometry(1, 1);
		// uv.y = 0 — «голова» полосы, uv.y = 1 — хвост
		const base = new Float32Array(count * 3);
		const seed = new Float32Array(count);
		const v = new THREE.Vector3();
		for (let i = 0; i < count; i++) {
			const s = -40 + r() * 1100;
			const ang = r() * Math.PI * 2;
			const rad = 5 + r() ** 0.7 * 130;
			v.copy(P0)
				.addScaledVector(DIR, s)
				.addScaledVector(AXIS_U, Math.cos(ang) * rad)
				.addScaledVector(AXIS_V, Math.sin(ang) * rad);
			base.set([v.x, v.y, v.z], i * 3);
			seed[i] = r();
		}
		g.setAttribute("aBase", new THREE.InstancedBufferAttribute(base, 3));
		g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seed, 1));
		return g;
	}, [count]);

	const mesh = useRef<THREE.InstancedMesh>(null);
	const uniforms = useMemo(
		() => ({
			uWarp: { value: 0 },
			uDir: { value: DIR.clone() },
			uHigh: { value: 0 },
		}),
		[],
	);

	useFrame(() => {
		uniforms.uWarp.value = shared.warp;
		uniforms.uHigh.value = audio.high;
		if (mesh.current) mesh.current.visible = shared.warp > 0.001;
	});

	return (
		<instancedMesh
			ref={mesh}
			args={[geometry, undefined, count]}
			frustumCulled={false}
		>
			<shaderMaterial
				args={[
					{
						vertexShader: warpVert,
						fragmentShader: warpFrag,
						uniforms: uniforms,
					},
				]}
				transparent
				depthWrite={false}
				side={THREE.DoubleSide}
				blending={THREE.AdditiveBlending}
			/>
		</instancedMesh>
	);
}

/* ───────────────────────── Звезда (солнце) ───────────────────────── */

const sunVert = /* glsl */ `
varying vec3 vN;
varying vec3 vView;
varying vec3 vObj;
void main() {
	vec4 mv = modelViewMatrix * vec4(position, 1.0);
	vN = normalize(normalMatrix * normal);
	vView = normalize(-mv.xyz);
	vObj = normalize(position);
	gl_Position = projectionMatrix * mv;
}`;

// 3D simplex noise (Ashima Arts / Stefan Gustavson, MIT)
const simplex3 = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
	const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
	const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
	vec3 i = floor(v + dot(v, C.yyy));
	vec3 x0 = v - i + dot(i, C.xxx);
	vec3 g = step(x0.yzx, x0.xyz);
	vec3 l = 1.0 - g;
	vec3 i1 = min(g.xyz, l.zxy);
	vec3 i2 = max(g.xyz, l.zxy);
	vec3 x1 = x0 - i1 + C.xxx;
	vec3 x2 = x0 - i2 + C.yyy;
	vec3 x3 = x0 - D.yyy;
	i = mod289(i);
	vec4 p = permute(permute(permute(
		i.z + vec4(0.0, i1.z, i2.z, 1.0))
		+ i.y + vec4(0.0, i1.y, i2.y, 1.0))
		+ i.x + vec4(0.0, i1.x, i2.x, 1.0));
	float n_ = 0.142857142857;
	vec3 ns = n_ * D.wyz - D.xzx;
	vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
	vec4 x_ = floor(j * ns.z);
	vec4 y_ = floor(j - 7.0 * x_);
	vec4 x = x_ * ns.x + ns.yyyy;
	vec4 y = y_ * ns.x + ns.yyyy;
	vec4 h = 1.0 - abs(x) - abs(y);
	vec4 b0 = vec4(x.xy, y.xy);
	vec4 b1 = vec4(x.zw, y.zw);
	vec4 s0 = floor(b0) * 2.0 + 1.0;
	vec4 s1 = floor(b1) * 2.0 + 1.0;
	vec4 sh = -step(h, vec4(0.0));
	vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
	vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
	vec3 p0 = vec3(a0.xy, h.x);
	vec3 p1 = vec3(a0.zw, h.y);
	vec3 p2 = vec3(a1.xy, h.z);
	vec3 p3 = vec3(a1.zw, h.w);
	vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
	p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
	vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
	m = m * m;
	return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
float fbm(vec3 p) {
	float f = 0.0;
	float a = 0.5;
	for (int i = 0; i < 5; i++) {
		f += a * snoise(p);
		p = p * 2.03 + 11.7;
		a *= 0.5;
	}
	return f;
}`;

const sunFrag = /* glsl */ `
uniform float uTime;
uniform float uBass;
varying vec3 vN;
varying vec3 vView;
varying vec3 vObj;
${simplex3}
void main() {
	vec3 p = vObj * 3.2;
	float t = uTime * 0.04;
	// Медленно текущая «грануляция»: fbm с искажением координат
	vec3 warp = vec3(fbm(p + vec3(t, 0.0, 0.0)), fbm(p + vec3(0.0, t * 1.3, 5.2)), fbm(p + vec3(3.1, 0.0, t)));
	float n = fbm(p * 1.6 + warp * 1.4 - t * 0.5);
	float cells = 0.5 + 0.5 * n;
	float spots = smoothstep(0.62, 0.88, 0.5 + 0.5 * fbm(p * 0.7 + 40.0 + t * 0.2));

	// Потемнение к краю диска (limb darkening): I(mu) = 1 - u(1 - mu^a)
	float mu = clamp(dot(normalize(vN), normalize(vView)), 0.0, 1.0);
	float limb = 1.0 - 0.72 * (1.0 - pow(mu, 0.55));

	vec3 hot = vec3(1.0, 0.97, 0.92);
	vec3 cool = vec3(1.0, 0.8, 0.62);
	vec3 col = mix(cool, hot, smoothstep(0.25, 0.8, cells));
	col *= 0.4 + 0.85 * cells;
	col *= 1.0 - spots * 0.55;
	// Край краснеет и темнеет, как у настоящей звезды
	col *= mix(vec3(1.0, 0.7, 0.5), vec3(1.0), pow(mu, 0.3));
	col *= limb * (1.55 + uBass * 0.7);
	gl_FragColor = vec4(col, 1.0);
}`;

const glowFrag = /* glsl */ `
uniform float uIntensity;
uniform float uTime;
varying vec2 vUv;
void main() {
	vec2 p = vUv - 0.5;
	float d = length(p);
	// Плотное гало только вокруг диска — фон остаётся чёрным
	float g = exp(-d * 18.0) * 0.6 + exp(-d * 50.0) * 1.2;
	// 6 тонких лучей: 4 основных крестом и 2 слабых по диагонали
	float ang = atan(p.y, p.x);
	float rays = pow(abs(cos(ang * 2.0)), 900.0) * exp(-d * 6.0) * 0.32;
	rays += pow(abs(cos(ang - 0.62)), 2400.0) * exp(-d * 9.0) * 0.14;
	vec3 col = vec3(0.72, 0.84, 1.0) * (g + rays) * smoothstep(0.5, 0.3, d);
	gl_FragColor = vec4(col * uIntensity, 1.0);
}`;

const glowVert = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

function Sun() {
	const pos = useMemo(() => alongDir(1150), []);
	const group = useRef<THREE.Group>(null);
	const sunU = useMemo(
		() => ({ uTime: { value: 0 }, uBass: { value: 0 } }),
		[],
	);
	const glowU = useMemo(
		() => ({ uIntensity: { value: 0.3 }, uTime: { value: 0 } }),
		[],
	);

	useFrame(({ clock }) => {
		const p = shared.progress;
		const reveal = smoothstep(0.45, 0.95, p);
		sunU.uTime.value = clock.elapsedTime;
		sunU.uBass.value = audio.bass;
		glowU.uIntensity.value = (0.25 + reveal * 0.35) * (1 + audio.bass * 0.6);
		if (group.current) {
			const s = 0.35 + reveal * 0.65 + audio.bass * 0.08;
			group.current.scale.setScalar(s);
		}
	});

	return (
		<group ref={group} position={pos}>
			<mesh>
				<sphereGeometry args={[42, 64, 64]} />
				<shaderMaterial
					args={[
						{ vertexShader: sunVert, fragmentShader: sunFrag, uniforms: sunU },
					]}
				/>
			</mesh>
			<Billboard>
				<mesh>
					<planeGeometry args={[950, 950]} />
					<shaderMaterial
						args={[
							{
								vertexShader: glowVert,
								fragmentShader: glowFrag,
								uniforms: glowU,
							},
						]}
						transparent
						depthWrite={false}
						blending={THREE.AdditiveBlending}
					/>
				</mesh>
			</Billboard>
		</group>
	);
}

/* ───────────────────────── Луна ───────────────────────── */

const moonFrag = /* glsl */ `
uniform vec3 uLight;
varying vec3 vN;
varying vec3 vView;
varying vec3 vObj;
float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float noise(vec3 p) {
	vec3 i = floor(p);
	vec3 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(
		mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
		mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
		f.z);
}
void main() {
	vec3 p = normalize(vObj);
	float maria = noise(p * 2.2) * 0.6 + noise(p * 5.0) * 0.3 + noise(p * 14.0) * 0.1;
	float albedo = mix(0.55, 1.0, smoothstep(0.35, 0.6, maria));
	// Резкий терминатор: узкий переход между светом и тенью
	float ndl = dot(normalize(vN), normalize(uLight));
	float lit = smoothstep(-0.015, 0.05, ndl) * (0.55 + 0.45 * clamp(ndl, 0.0, 1.0));
	float rim = pow(1.0 - max(dot(normalize(vN), vView), 0.0), 3.0);
	vec3 col = vec3(0.78, 0.84, 0.95) * albedo * lit * 1.6 + vec3(0.2, 0.3, 0.5) * rim * 0.12 * lit;
	gl_FragColor = vec4(col, 1.0);
}`;

const moonVert = /* glsl */ `
varying vec3 vN;
varying vec3 vView;
varying vec3 vObj;
void main() {
	// Всё в мировых координатах: свет задан в мире, луна не вращается
	vec4 world = modelMatrix * vec4(position, 1.0);
	vN = normalize(mat3(modelMatrix) * normal);
	vView = normalize(cameraPosition - world.xyz);
	vObj = position;
	gl_Position = projectionMatrix * viewMatrix * world;
}`;

/** Бледная луна над кварталом. Висит «на бесконечности» — следует за камерой. */
function Moon() {
	const group = useRef<THREE.Group>(null);
	const offset = useMemo(
		() => new THREE.Vector3(-0.32, 0.52, -0.8).normalize().multiplyScalar(900),
		[],
	);
	const uniforms = useMemo(() => {
		// Свет сбоку и чуть из-за луны: освещено меньше половины диска,
		// граница света и тени проходит через видимую сторону
		const dir = offset.clone().normalize();
		const side = new THREE.Vector3()
			.crossVectors(dir, new THREE.Vector3(0, 1, 0))
			.normalize();
		const light = side.multiplyScalar(-1).addScaledVector(dir, 0.3).normalize();
		return { uLight: { value: light } };
	}, [offset]);
	useFrame(({ camera }) => {
		group.current?.position.copy(camera.position).add(offset);
	});
	return (
		<group ref={group}>
			<mesh>
				<sphereGeometry args={[26, 48, 48]} />
				<shaderMaterial
					args={[
						{ vertexShader: moonVert, fragmentShader: moonFrag, uniforms },
					]}
				/>
			</mesh>
		</group>
	);
}

export function Sky() {
	return (
		<>
			<StarDome />
			<Moon />
			<Warp />
			<Sun />
		</>
	);
}
