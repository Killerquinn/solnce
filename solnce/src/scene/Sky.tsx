import { Billboard } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useControls } from "leva";
import { useEffect, useMemo, useRef } from "react";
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
	sunFx,
	sunStore,
} from "../shared";
import { cueTime, envelope, filmTime } from "../timeline";

/* ───────────────────────── Звёздный купол ───────────────────────── */

const starVert = /* glsl */ `
uniform float uTime;
uniform float uPixelRatio;
uniform float uBass;
uniform float uBright;
uniform float uKick; // удар бочки — лёгкое мерцание в такт
attribute float aSize;
attribute float aSeed;
attribute vec3 aColor;
varying vec3 vColor;
varying float vAlpha;
void main() {
	vec4 mv = modelViewMatrix * vec4(position, 1.0);
	float tw = 0.55 + 0.45 * sin(uTime * (0.5 + aSeed * 2.5) + aSeed * 80.0);
	float pulse = 1.0 + uBass * 1.2 * step(0.9, aSeed);
	// У каждой звезды своя сила отклика на удар — небо мерцает, а не мигает разом
	float kick = 1.0 + uKick * 0.6 * fract(aSeed * 13.7);
	gl_PointSize = aSize * uPixelRatio * (0.75 + 0.5 * tw) * pulse * (0.85 + 0.15 * kick);
	gl_Position = projectionMatrix * mv;
	vColor = aColor;
	vAlpha = (0.35 + 0.65 * tw) * uBright * kick;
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
	const dim = useControls("по тексту", {
		depth: {
			value: 0.92,
			min: 0,
			max: 1,
			step: 0.01,
			label: "«потушит свет»: звёзды",
		},
	});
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
			uKick: { value: 0 },
		}),
		[],
	);

	useFrame(({ camera, clock, gl }) => {
		// Размер точек — в пикселях рендера, а он теперь низкого разрешения
		uniforms.uPixelRatio.value = Math.max(gl.getPixelRatio(), 0.5);
		group.current?.position.copy(camera.position);
		uniforms.uTime.value = clock.elapsedTime;
		uniforms.uBass.value = audio.bass;
		uniforms.uKick.value = audio.kick;
		// Над городом засветка мешает — звёзды разгораются по мере подъёма
		uniforms.uBright.value =
			(0.45 + 0.55 * smoothstep(0.3, 0.65, shared.progress)) *
			// «Мир потушит свет»: звёзды гаснут на 5 секунд и возвращаются
			(1 -
				dim.depth *
					envelope(filmTime(), cueTime(shared.cues.lightsOut), 0.8, 3.4, 1.6));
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
// Положение задаётся в цилиндрических координатах вокруг оси полёта:
// так тоннель можно закручивать и «прокручивать» навстречу камере.
const WARP_SPAN = 1100;
const warpVert = /* glsl */ `
uniform float uWarp;
uniform vec3 uDir;
uniform vec3 uP0;
uniform vec3 uU;
uniform vec3 uV;
uniform float uFlow;   // накопленный путь течения лучей (быстрее на басу)
uniform float uSwirl;  // накопленный угол закрутки тоннеля
uniform float uTwist;  // «винт»: дальние лучи повёрнуты сильнее
uniform float uBass;
uniform float uBoost;  // взрыв на первой ноте
attribute vec3 aPolar; // s (вдоль оси), угол, радиус
attribute float aSeed;
varying vec2 vUv;
varying float vSeed;
void main() {
	float s = mod(aPolar.x - uFlow, ${WARP_SPAN.toFixed(1)}) - 40.0;
	float ang = aPolar.y + uSwirl + s * uTwist;
	vec3 base = uP0 + uDir * s + (uU * cos(ang) + uV * sin(ang)) * aPolar.z;
	// Длина: от баса и от взрыва на входе
	float len = uWarp * (25.0 + aSeed * 220.0) * (0.55 + uBass * 1.3) * (1.0 + uBoost * 1.6);
	vec3 along = base - uDir * len * uv.y;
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
uniform float uWarm;   // ближе к солнцу — теплее
uniform float uBoost;
varying vec2 vUv;
varying float vSeed;
void main() {
	vec3 cold = mix(vec3(0.72, 0.84, 1.0), vec3(0.92, 0.95, 1.0), step(0.85, vSeed));
	vec3 warm = mix(vec3(1.0, 0.88, 0.72), vec3(1.0, 0.8, 0.6), step(0.85, vSeed));
	vec3 col = mix(cold, warm, uWarm);
	float across = 1.0 - abs(vUv.x - 0.5) * 2.0;
	float a = uWarp * pow(1.0 - vUv.y, 1.5) * across * (0.35 + 0.65 * vSeed);
	gl_FragColor = vec4(col * 1.1 * (1.0 + uBoost * 1.2), a * 0.7);
}`;

function Warp({ count = 1500 }) {
	const geometry = useMemo(() => {
		const r = rng(9);
		const g = new THREE.PlaneGeometry(1, 1);
		// uv.y = 0 — «голова» полосы, uv.y = 1 — хвост
		const polar = new Float32Array(count * 3);
		const seed = new Float32Array(count);
		for (let i = 0; i < count; i++) {
			const s = r() * WARP_SPAN;
			const ang = r() * Math.PI * 2;
			const rad = 5 + r() ** 0.7 * 130;
			polar.set([s, ang, rad], i * 3);
			seed[i] = r();
		}
		g.setAttribute("aPolar", new THREE.InstancedBufferAttribute(polar, 3));
		g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seed, 1));
		return g;
	}, [count]);

	const mesh = useRef<THREE.InstancedMesh>(null);
	const uniforms = useMemo(
		() => ({
			uWarp: { value: 0 },
			uDir: { value: DIR.clone() },
			uP0: { value: P0.clone() },
			uU: { value: AXIS_U.clone() },
			uV: { value: AXIS_V.clone() },
			uFlow: { value: 0 },
			uSwirl: { value: 0 },
			uTwist: { value: 0 },
			uBass: { value: 0 },
			uBoost: { value: 0 },
			uWarm: { value: 0 },
		}),
		[],
	);
	const w = useControls("гиперпрыжок", {
		flow: { value: 1, min: 0, max: 3, step: 0.05, label: "скорость лучей" },
		swirl: { value: 1, min: 0, max: 3, step: 0.05, label: "закрутка" },
		warm: { value: 1, min: 0, max: 1, step: 0.05, label: "тёплый сдвиг" },
	});

	useFrame((_, dt) => {
		const p = shared.progress;
		const warp = shared.warp;
		// Течение лучей навстречу камере: быстрее на басу и при взрыве
		uniforms.uFlow.value +=
			dt * warp * w.flow * (30 + audio.bass * 140) * (1 + shared.boost * 4);
		// Закрутка вокруг оси: медленно, усиливается к кульминации (конец прыжка)
		const climax = smoothstep(0.72, 0.87, p);
		uniforms.uSwirl.value +=
			dt * warp * w.swirl * (0.04 + 0.45 * climax * climax);
		uniforms.uTwist.value = 0.0006 * w.swirl * climax;
		uniforms.uWarp.value = warp;
		uniforms.uBass.value = audio.playing ? audio.bass : 0.45;
		uniforms.uBoost.value = shared.boost;
		uniforms.uWarm.value = w.warm * smoothstep(0.76, 0.9, p);
		if (mesh.current) mesh.current.visible = warp > 0.001;
	});

	return (
		<instancedMesh
			ref={mesh}
			args={[geometry, undefined, count]}
			frustumCulled={false}
		>
			<shaderMaterial
				args={[{ vertexShader: warpVert, fragmentShader: warpFrag, uniforms }]}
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

/* Анаморфные лучи-блики: тонкие холодные линии через центр солнца */
const streakFrag = /* glsl */ `
uniform float uIntensity;
uniform vec4 uAngles;
uniform vec4 uGains;
varying vec2 vUv;
float streak(vec2 p, float ang, float falloff, float width) {
	vec2 dir = vec2(cos(ang), sin(ang));
	float along = dot(p, dir);
	float across = dot(p, vec2(-dir.y, dir.x));
	// Длинный хвост вдоль, очень тонкий поперёк; к краю плоскости — в ноль
	return exp(-abs(along) * falloff) * exp(-pow(across / width, 2.0)) * smoothstep(0.5, 0.38, abs(along));
}
void main() {
	vec2 p = vUv - 0.5;
	float s = streak(p, uAngles.x, 2.6, 0.00011) * uGains.x
		+ streak(p, uAngles.y, 4.0, 0.00008) * uGains.y
		+ streak(p, uAngles.z, 5.0, 0.00007) * uGains.z
		+ streak(p, uAngles.w, 6.0, 0.00006) * uGains.w;
	gl_FragColor = vec4(vec3(0.55, 0.72, 1.0) * s * uIntensity, 1.0);
}`;

/** Отдаёт меш солнца в sunStore (для GodRays); при размонтировании — null */
const registerSun = (mesh: THREE.Mesh | null) => sunStore.set(mesh);

/** Базовый наклон, амплитуда, две частоты и фазы покачивания для каждого луча */
const STREAKS = [
	{ base: 0, amp: 0.035, f1: 0.23, f2: 0.61, p1: 0.0, p2: 1.7, gain: 1 },
	{ base: 0.085, amp: 0.05, f1: 0.17, f2: 0.47, p1: 2.1, p2: 0.4, gain: 0.45 },
	{ base: -0.07, amp: 0.045, f1: 0.29, f2: 0.53, p1: 4.0, p2: 2.9, gain: 0.32 },
	{ base: 0.16, amp: 0.06, f1: 0.13, f2: 0.71, p1: 5.3, p2: 3.6, gain: 0.22 },
];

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
	const streakU = useMemo(
		() => ({
			uIntensity: { value: 0 },
			uAngles: { value: new THREE.Vector4() },
			uGains: { value: new THREE.Vector4() },
		}),
		[],
	);
	const fx = useControls("солнце", {
		streaks: { value: 3, min: 2, max: 4, step: 1, label: "лучей-бликов" },
		streakGain: {
			value: 0.6,
			min: 0,
			max: 3,
			step: 0.01,
			label: "яркость бликов",
		},
		wobble: { value: 1, min: 0, max: 3, step: 0.05, label: "покачивание" },
	});

	useFrame(({ clock }) => {
		// Блики: сумма двух синусов с разной частотой — неравномерное покачивание.
		// От курсора не зависят.
		const t = clock.elapsedTime;
		const a = [0, 0, 0, 0];
		const g = [0, 0, 0, 0];
		STREAKS.forEach((st, i) => {
			const sway =
				Math.sin(t * st.f1 + st.p1) + 0.6 * Math.sin(t * st.f2 + st.p2);
			a[i] = st.base + st.amp * fx.wobble * sway;
			g[i] = i < fx.streaks ? st.gain : 0;
		});
		streakU.uAngles.value.set(a[0], a[1], a[2], a[3]);
		streakU.uGains.value.set(g[0], g[1], g[2], g[3]);
		streakU.uIntensity.value =
			fx.streakGain * sunFx(shared.progress) * (1 + audio.bass * 0.5);

		const p = shared.progress;
		const reveal = smoothstep(0.45, 0.95, p);
		sunU.uTime.value = clock.elapsedTime;
		sunU.uBass.value = audio.bass;
		// Ореол тише прежнего: −20% яркости на экране (с учётом тонмаппинга)
		glowU.uIntensity.value =
			0.7 * (0.25 + reveal * 0.35) * (1 + audio.bass * 0.6);
		if (group.current) {
			const s = 0.35 + reveal * 0.65 + audio.bass * 0.08;
			group.current.scale.setScalar(s);
		}
	});

	return (
		<group ref={group} position={pos}>
			{/* Источник для GodRays: по требованию postprocessing — transparent и без записи глубины */}
			<mesh ref={registerSun}>
				<sphereGeometry args={[42, 64, 64]} />
				<shaderMaterial
					args={[
						{ vertexShader: sunVert, fragmentShader: sunFrag, uniforms: sunU },
					]}
					transparent
					depthWrite={false}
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
			<Billboard>
				{/* Блик объектива — поверх всего, как настоящий анаморфный артефакт */}
				<mesh renderOrder={20}>
					<planeGeometry args={[6000, 6000]} />
					<shaderMaterial
						args={[
							{
								vertexShader: glowVert,
								fragmentShader: streakFrag,
								uniforms: streakU,
							},
						]}
						transparent
						depthWrite={false}
						depthTest={false}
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
uniform float uAmbient;
// Надпись на обратной стороне: текстура и базис в координатах самой луны
uniform sampler2D uMsg;
uniform vec3 uMsgBack;   // центр надписи (смотрит от зрителя)
uniform vec3 uMsgRight;  // «вправо» для читающего после поворота
uniform vec3 uMsgUp;
uniform float uMsgWidth; // ширина надписи в долях радиуса
uniform float uMsgAspect;
uniform float uMsgShift; // сдвиг надписи вдоль строки (доли радиуса), к видимому центру диска
varying vec3 vN;
varying vec3 vView;
varying vec3 vObj;
float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
vec3 hash33(vec3 p) {
	p = fract(p * vec3(0.1031, 0.1030, 0.0973));
	p += dot(p, p.yxz + 33.33);
	return fract((p.xxy + p.yxx) * p.zyx);
}
float noise(vec3 p) {
	vec3 i = floor(p);
	vec3 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(
		mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
		mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
		f.z);
}
// Кратеры: клеточный шум на сфере. Чаша темнее, вал светлее.
void craters(vec3 p, float freq, inout float bowl, inout float rim) {
	vec3 q = p * freq;
	vec3 i = floor(q);
	vec3 f = fract(q);
	for (int z = -1; z <= 1; z++)
	for (int y = -1; y <= 1; y++)
	for (int x = -1; x <= 1; x++) {
		vec3 g = vec3(float(x), float(y), float(z));
		vec3 h = hash33(i + g);
		if (h.z < 0.4) continue; // не в каждой клетке кратер
		float rad = 0.18 + 0.3 * h.y;
		float t = length(g + h - f) / rad;
		bowl = max(bowl, 1.0 - smoothstep(0.55, 1.0, t));
		rim = max(rim, exp(-pow((t - 1.05) * 6.0, 2.0)));
	}
}
void main() {
	vec3 p = normalize(vObj);
	float maria = noise(p * 2.2) * 0.6 + noise(p * 5.0) * 0.3 + noise(p * 14.0) * 0.1;
	float albedo = mix(0.5, 1.0, smoothstep(0.35, 0.6, maria));
	float bowl = 0.0;
	float rim = 0.0;
	craters(p, 3.0, bowl, rim);
	craters(p + 17.0, 7.0, bowl, rim);
	albedo *= (1.0 - 0.32 * bowl) * (1.0 + 0.35 * rim);
	// Резкий терминатор: узкий переход между светом и тенью
	float ndl = dot(normalize(vN), normalize(uLight));
	float lit = smoothstep(-0.015, 0.05, ndl) * (0.55 + 0.45 * clamp(ndl, 0.0, 1.0));
	// Пепельный свет: тёмная сторона не чёрная дыра, а едва видимый силуэт
	lit = max(lit, uAmbient);
	float rimLight = pow(1.0 - max(dot(normalize(vN), vView), 0.0), 3.0);
	vec3 col = vec3(0.78, 0.84, 0.95) * albedo * lit * 1.6 + vec3(0.2, 0.3, 0.5) * rimLight * 0.12 * lit;

	// «спасибо <3»: ортогональная проекция на полусферу, обращённую от зрителя
	float facing = dot(p, uMsgBack);
	if (facing > 0.2) {
		vec2 q = vec2(dot(p, uMsgRight), dot(p, uMsgUp));
		vec2 uv = vec2((q.x - uMsgShift) / uMsgWidth + 0.5, q.y * uMsgAspect / uMsgWidth + 0.5);
		if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
			float m = texture2D(uMsg, uv).r * smoothstep(0.2, 0.45, facing);
			// Чёрные буквы на свету; в тени (луна теперь освещена со стороны солнца
			// и часто повёрнута к зрителю тёмным боком) — тихое серебристое свечение
			vec3 ink = mix(vec3(0.16, 0.18, 0.22), vec3(0.0), smoothstep(0.08, 0.35, lit));
			col = mix(col, ink, m);
		}
	}
	gl_FragColor = vec4(col, 1.0);
}`;

const moonVert = /* glsl */ `
varying vec3 vN;
varying vec3 vView;
varying vec3 vObj;
void main() {
	// Освещение в мировых координатах: свет неподвижен, поверхность
	// проворачивается сквозь границу света и тени
	vec4 world = modelMatrix * vec4(position, 1.0);
	vN = normalize(mat3(modelMatrix) * normal);
	vView = normalize(cameraPosition - world.xyz);
	vObj = position;
	gl_Position = projectionMatrix * viewMatrix * world;
}`;

const MOON_DIST = 900;

/*
 * Орбита в финале: вокруг солнца, в плоскости, наклонённой к зрителю.
 * θ = π — луна слева, θ = π/2 — прямо перед солнцем (затмение), θ = 0 — справа.
 */
const SUN_POS = alongDir(1150);
const ORBIT_R = 170;
const ORBIT_W = (Math.PI * 2) / 120; // оборот за 2 минуты
/** Когда луна в левой точке орбиты (≈ начало финала) */
const ORBIT_T0 = 196;
const ORBIT_SCALE = 1.45;
const CAM_R = new THREE.Vector3()
	.crossVectors(DIR, THREE.Object3D.DEFAULT_UP)
	.normalize();
const CAM_U = new THREE.Vector3().crossVectors(CAM_R, DIR).normalize();
/** Вторая ось орбиты: к зрителю (почти без наклона — проход точно через диск солнца) */
const ORBIT_B = DIR.clone().negate().addScaledVector(CAM_U, 0.025).normalize();
/** С какого момента луну можно крутить */
const MOON_INTERACTIVE_FROM = 0.9;
/** Радиан на пиксель перетаскивания */
const DRAG_SPEED = 0.008;

/** Надпись для обратной стороны луны: белые буквы на чёрном (маска), строки — по одной. */
function messageTexture(lines: string[]) {
	const c = document.createElement("canvas");
	c.width = 512;
	c.height = 300; // строки ближе к центру диска — там он шире
	const tex = new THREE.CanvasTexture(c);
	tex.anisotropy = 4;
	const draw = () => {
		const g = c.getContext("2d");
		if (!g) return;
		g.fillStyle = "#000";
		g.fillRect(0, 0, c.width, c.height);
		g.fillStyle = "#fff";
		g.textAlign = "center";
		g.textBaseline = "middle";
		const step = c.height / lines.length;
		// Один кегль на все строки: самый крупный, при котором влезает самая длинная
		let size = Math.min(200, step * 0.9);
		const font = (px: number) =>
			`500 ${px}px Oswald, "Arial Narrow", sans-serif`;
		g.font = font(size);
		const widest = Math.max(...lines.map((line) => g.measureText(line).width));
		if (widest > c.width * 0.92) size *= (c.width * 0.92) / widest;
		g.font = font(size);
		lines.forEach((line, i) => {
			g.fillText(line, c.width / 2, step * (i + 0.5) + 6);
		});
		tex.needsUpdate = true;
	};
	draw();
	// Перерисуем, когда подгрузится шрифт страницы
	document.fonts?.ready.then(draw);
	return { texture: tex, aspect: c.width / c.height };
}

type MoonDrag = {
	active: boolean;
	hover: boolean;
	x: number;
	y: number;
	t: number;
	vx: number;
	vy: number;
};

const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _parentQ = new THREE.Quaternion();

/** Поворот луны «за поверхность»: вправо — поверхность едет вправо, вниз — вниз. */
function rotateMoon(
	m: THREE.Object3D | null,
	cam: THREE.Camera,
	dx: number,
	dy: number,
) {
	if (!m) return;
	_up.set(0, 1, 0).applyQuaternion(cam.quaternion);
	_right.set(1, 0, 0).applyQuaternion(cam.quaternion);
	// Оси камеры → в систему координат родителя (луна вложена в группу выравнивания)
	if (m.parent) {
		m.parent.getWorldQuaternion(_parentQ).invert();
		_up.applyQuaternion(_parentQ);
		_right.applyQuaternion(_parentQ);
	}
	_qa.setFromAxisAngle(_up, dx * DRAG_SPEED);
	_qb.setFromAxisAngle(_right, dy * DRAG_SPEED);
	m.quaternion.premultiply(_qa).premultiply(_qb);
}

function moonCursor(d: MoonDrag) {
	document.body.style.cursor = d.active ? "grabbing" : d.hover ? "grab" : "";
}

/**
 * Бледная луна. Висит «на бесконечности» — следует за камерой.
 * В финале выплывает левее солнца, растёт, и её можно крутить мышью
 * или пальцем (с инерцией).
 */
function Moon() {
	const group = useRef<THREE.Group>(null);
	const mesh = useRef<THREE.Mesh>(null);
	const align = useRef<THREE.Group>(null);
	const orbitExtra = useRef(0);
	const camera = useThree((s) => s.camera);

	const startDir = useMemo(
		() => new THREE.Vector3(-0.32, 0.52, -0.8).normalize(),
		[],
	);
	const endDir = useMemo(
		() =>
			DIR.clone()
				.addScaledVector(AXIS_U, -0.5)
				.addScaledVector(AXIS_V, 0.08)
				.normalize(),
		[],
	);
	const message = useMemo(() => messageTexture(["спасибо", "что ты есть"]), []);
	useEffect(() => () => message.texture.dispose(), [message]);
	const uniforms = useMemo(() => {
		// Базис надписи — под жест «потянуть вбок». Перетаскивание вбок вращает луну
		// вокруг «верха» финальной камеры (U); пол-оборота отражает вектор v → 2(v·U)U − v.
		// Значит, к зрителю (−endDir) придёт точка B = endDir − 2(endDir·U)U,
		// «верх» надписи должен совпасть с U, а её «право» — с −R (после поворота станет R).
		const camR = new THREE.Vector3()
			.crossVectors(DIR, THREE.Object3D.DEFAULT_UP)
			.normalize();
		const camU = new THREE.Vector3().crossVectors(camR, DIR).normalize();
		const back = endDir
			.clone()
			.addScaledVector(camU, -2 * endDir.dot(camU))
			.normalize();
		const up = camU.clone().addScaledVector(back, -camU.dot(back)).normalize();
		const right = new THREE.Vector3().crossVectors(back, up).normalize();
		if (right.dot(camR) > 0) right.negate();
		return {
			uLight: { value: new THREE.Vector3() },
			uAmbient: { value: 0 },
			uMsg: { value: message.texture },
			uMsgBack: { value: back },
			uMsgRight: { value: right },
			uMsgUp: { value: up },
			uMsgWidth: { value: 1.3 },
			uMsgAspect: { value: message.aspect },
			uMsgShift: { value: -0.04 },
		};
	}, [endDir, message]);
	const tmp = useMemo(
		() => ({
			dir: new THREE.Vector3(),
			side: new THREE.Vector3(),
			sky: new THREE.Vector3(),
			orbit: new THREE.Vector3(),
			pos: new THREE.Vector3(),
			view: new THREE.Vector3(),
			lightA: new THREE.Vector3(),
			lightB: new THREE.Vector3(),
		}),
		[],
	);
	const drag = useRef({
		active: false,
		hover: false,
		x: 0,
		y: 0,
		t: 0,
		vx: 0,
		vy: 0,
	});

	// Перетаскивание слушаем на window: палец/мышь могут уйти с луны
	useEffect(() => {
		const onMove = (e: PointerEvent) => {
			const d = drag.current;
			if (!d.active) return;
			const now = performance.now();
			const dx = e.clientX - d.x;
			const dy = e.clientY - d.y;
			const dt = Math.max(1, now - d.t) / 1000;
			rotateMoon(mesh.current, camera, dx, dy);
			// Скорость для инерции (пикс/с), сглаженная
			d.vx = d.vx * 0.5 + (dx / dt) * 0.5;
			d.vy = d.vy * 0.5 + (dy / dt) * 0.5;
			d.x = e.clientX;
			d.y = e.clientY;
			d.t = now;
		};
		const onUp = () => {
			const d = drag.current;
			if (!d.active) return;
			d.active = false;
			// Отпустили после паузы — без броска
			if (performance.now() - d.t > 80) {
				d.vx = 0;
				d.vy = 0;
			}
			moonCursor(drag.current);
		};
		// Пока тянем луну пальцем, страница не должна прокручиваться
		const onTouchMove = (e: TouchEvent) => {
			if (drag.current.active) e.preventDefault();
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		window.addEventListener("pointercancel", onUp);
		window.addEventListener("touchmove", onTouchMove, { passive: false });
		return () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			window.removeEventListener("pointercancel", onUp);
			window.removeEventListener("touchmove", onTouchMove);
			document.body.style.cursor = "";
		};
	}, [camera]);

	useFrame(({ camera: cam }, dt) => {
		const p = shared.progress;
		// Небо над городом → орбита вокруг солнца в финале
		const e = smoothstep(0.84, 0.9, p);

		// 1) Луна «на бесконечности» над кварталом (следует за камерой)
		tmp.dir.copy(startDir);
		tmp.sky.copy(cam.position).addScaledVector(tmp.dir, MOON_DIST);
		tmp.side
			.crossVectors(tmp.dir, THREE.Object3D.DEFAULT_UP)
			.normalize()
			.negate();
		tmp.lightA.copy(tmp.side).addScaledVector(tmp.dir, 0.3).normalize();

		// 2) Орбита: после конца фильма луна продолжает идти по реальному времени
		if (p > 0.999) orbitExtra.current += dt;
		else orbitExtra.current = 0;
		const T = filmTime() + orbitExtra.current;
		const th = Math.PI - ORBIT_W * (T - ORBIT_T0);
		tmp.orbit
			.copy(SUN_POS)
			.addScaledVector(CAM_R, Math.cos(th) * ORBIT_R)
			.addScaledVector(ORBIT_B, Math.sin(th) * ORBIT_R);
		// Освещённая сторона всегда смотрит на солнце
		tmp.lightB.copy(SUN_POS).sub(tmp.orbit).normalize();

		const pos = tmp.pos.copy(tmp.sky).lerp(tmp.orbit, e);
		group.current?.position.copy(pos);
		group.current?.scale.setScalar(1 + (ORBIT_SCALE - 1) * e);
		uniforms.uLight.value.copy(tmp.lightA).lerp(tmp.lightB, e).normalize();
		uniforms.uAmbient.value = 0.022 * e;

		// Выравнивание: сторона луны «к зрителю» всегда одна и та же, где бы она
		// ни была на орбите, — поэтому пол-оборота рукой по-прежнему открывает надпись
		tmp.view.copy(pos).sub(cam.position).normalize();
		align.current?.quaternion.setFromUnitVectors(endDir, tmp.view);

		// Инерция после броска
		const d = drag.current;
		if (!d.active && (Math.abs(d.vx) > 0.5 || Math.abs(d.vy) > 0.5)) {
			rotateMoon(mesh.current, cam, d.vx * dt, d.vy * dt);
			const k = Math.exp(-dt * 2.2);
			d.vx *= k;
			d.vy *= k;
		}
		if (d.hover && p < MOON_INTERACTIVE_FROM) {
			d.hover = false;
			moonCursor(drag.current);
		}
	});

	return (
		<group ref={group}>
			<group ref={align}>
				<mesh
					ref={mesh}
					onPointerDown={(e) => {
						if (shared.progress < MOON_INTERACTIVE_FROM) return;
						e.stopPropagation();
						const d = drag.current;
						d.active = true;
						d.x = e.nativeEvent.clientX;
						d.y = e.nativeEvent.clientY;
						d.t = performance.now();
						d.vx = 0;
						d.vy = 0;
						moonCursor(drag.current);
					}}
					onPointerOver={() => {
						if (shared.progress < MOON_INTERACTIVE_FROM) return;
						drag.current.hover = true;
						moonCursor(drag.current);
					}}
					onPointerOut={() => {
						drag.current.hover = false;
						moonCursor(drag.current);
					}}
				>
					<sphereGeometry args={[26, 64, 64]} />
					<shaderMaterial
						args={[
							{ vertexShader: moonVert, fragmentShader: moonFrag, uniforms },
						]}
					/>
				</mesh>
			</group>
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
