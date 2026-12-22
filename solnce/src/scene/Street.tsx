import { Billboard } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useControls } from "leva";
import { useMemo } from "react";
import * as THREE from "three";
import { FOG_COLOR, FOG_DENSITY, shared as sceneState } from "../shared";
import { cueTime, filmTime } from "../timeline";
import { noise2D } from "./glsl";
import { LAMP_COLORS, LAMPS, LAMPS_LIVE } from "./lamps";
import { CROSS_Z, ROAD_HALF } from "./layout";
import { StreetLamps } from "./StreetLamps";

/* ───────────────────────── Фонари ───────────────────────── */

const LAMP_COUNT = LAMPS.length;

/** Общий кусок шейдера: тёплый свет фонарей, лунный свет и туман. */
const lighting = /* glsl */ `
uniform vec4 uLamps[${LAMP_COUNT}];
uniform vec3 uLampCols[${LAMP_COUNT}]; // шары — тёплый белый, натрий — оранжевый
uniform float uLampGain;
// Мигающий жёлтый светофоров перекрёстка: позиции и текущая яркость
uniform vec3 uSignals[4];
uniform float uSignal;
uniform vec3 uSignalCol; // мигающий жёлтый или красный «запрет»
uniform vec3 uFog;
uniform float uFogDensity;
const vec3 MOON_DIR = vec3(-0.5, 0.55, -0.6);

vec3 lampLight(vec3 world, vec3 n, out vec3 spec, float shininess) {
	vec3 sum = vec3(0.0);
	spec = vec3(0.0);
	vec3 v = normalize(cameraPosition - world);
	for (int i = 0; i < ${LAMP_COUNT}; i++) {
		vec4 l = uLamps[i];
		if (l.w <= 0.0) continue;
		vec3 L = l.xyz - world;
		float d2 = dot(L, L);
		float att = l.w * uLampGain / (1.0 + d2 * 0.05);
		vec3 ld = normalize(L);
		sum += uLampCols[i] * max(dot(n, ld), 0.0) * att;
		vec3 h = normalize(ld + v);
		spec += uLampCols[i] * pow(max(dot(n, h), 0.0), shininess) * att;
	}
	if (uSignal > 0.001) {
		for (int i = 0; i < 4; i++) {
			vec3 L = uSignals[i] - world;
			float att = uSignal * 0.55 / (1.0 + dot(L, L) * 0.09);
			vec3 ld = normalize(L);
			sum += uSignalCol * max(dot(n, ld), 0.0) * att;
			spec += uSignalCol * pow(max(dot(n, normalize(ld + v)), 0.0), shininess) * att;
		}
	}
	return sum;
}

// Отражение одного источника в мокром асфальте: вытянутая к камере дорожка.
// Луч взгляда отражается от земли вверх; чем ближе источник к этому лучу —
// тем ярче. Поперёк — узко, по вертикали — широко (так тянутся блики на мокрой дороге).
float wetStreak(vec3 world, vec3 R, vec3 side, vec3 L) {
	vec3 d = L - world;
	float t = dot(d, R);
	if (t <= 0.0) return 0.0;
	vec3 e = d - R * t;
	float h = dot(e, side);
	float v = length(e - side * h);
	// Короткие дорожки: вытяжка по вертикали почти не растёт с расстоянием,
	// дальние фонари гаснут быстрее — иначе блики тянутся через полкадра
	float w = 0.22 + t * 0.01;
	float W = 0.7 + t * 0.06;
	return exp(-h * h / (w * w)) * exp(-v * v / (W * W)) / (1.0 + t * 0.08);
}

vec3 wetReflections(vec3 world) {
	vec3 V = normalize(cameraPosition - world);
	vec3 R = reflect(-V, vec3(0.0, 1.0, 0.0));
	vec3 side = normalize(cross(R, vec3(0.0, 1.0, 0.0)) + vec3(1e-5));
	vec3 sum = vec3(0.0);
	for (int i = 0; i < ${LAMP_COUNT}; i++) {
		vec4 l = uLamps[i];
		if (l.w <= 0.0) continue;
		sum += uLampCols[i] * l.w * uLampGain * wetStreak(world, R, side, l.xyz);
	}
	if (uSignal > 0.001) {
		for (int i = 0; i < 4; i++) sum += uSignalCol * uSignal * 0.8 * wetStreak(world, R, side, uSignals[i]);
	}
	return sum;
}

vec3 applyFog(vec3 col, float dist) {
	return mix(col, uFog, clamp(1.0 - exp(-dist * uFogDensity), 0.0, 1.0));
}`;

/* ───────────────────────── Снег на обочинах ───────────────────────── */

const snowHeight = /* glsl */ `
${noise2D}
// Высота сугробов: пологие волны, мелкие бугры и валы от снегоуборщика
// вдоль бордюров главной и поперечной улиц
float snowH(vec2 p) {
	float edge = abs(p.x) - ${ROAD_HALF.toFixed(1)};
	float edgeX = abs(p.y - (${CROSS_Z.toFixed(1)})) - ${ROAD_HALF.toFixed(1)};
	float bank = 0.45 * max(exp(-pow((edge - 0.9) / 0.7, 2.0)), exp(-pow((edgeX - 0.9) / 0.7, 2.0)));
	float base = 0.16 + 0.24 * fbm2(p * 0.12) + 0.07 * fbm2(p * 0.7 + 3.0);
	return (base + bank) * smoothstep(0.0, 0.35, edge) * smoothstep(0.0, 0.35, edgeX);
}`;

const snowVert = /* glsl */ `
${snowHeight}
varying vec3 vWorld;
varying float vDist;
void main() {
	vec4 world = modelMatrix * vec4(position, 1.0);
	world.y += snowH(world.xz);
	vWorld = world.xyz;
	vec4 mv = viewMatrix * world;
	vDist = -mv.z;
	gl_Position = projectionMatrix * mv;
}`;

const snowFrag = /* glsl */ `
${snowHeight}
${lighting}
uniform float uBump;
varying vec3 vWorld;
varying float vDist;
void main() {
	vec2 p = vWorld.xz;
	// Поперечная дорога рисуется своим мешем — здесь снега нет
	if (abs(p.y - (${CROSS_Z.toFixed(1)})) < ${ROAD_HALF.toFixed(1)}) discard;
	// Нормаль из рельефа (конечные разности)
	float e = 0.15;
	vec3 n = normalize(vec3(snowH(p - vec2(e, 0.0)) - snowH(p + vec2(e, 0.0)), 2.0 * e,
		snowH(p - vec2(0.0, e)) - snowH(p + vec2(0.0, e))));
	// Мелкий шум в нормали — «normal map» снежной корки; гасим вдали, чтобы не рябил
	vec2 q = p * 2.6;
	float fade = 1.0 - smoothstep(0.25, 0.9, length(fwidth(q)));
	float ex = vnoise(q + vec2(0.05, 0.0)) - vnoise(q - vec2(0.05, 0.0));
	float ez = vnoise(q + vec2(0.0, 0.05)) - vnoise(q - vec2(0.0, 0.05));
	n = normalize(n + vec3(-ex, 0.0, -ez) * uBump * fade * 4.0);

	vec3 albedo = vec3(0.85, 0.9, 0.97);
	vec3 col = albedo * (vec3(0.016, 0.02, 0.032) + vec3(0.05, 0.065, 0.1) * max(dot(n, normalize(MOON_DIR)), 0.0));
	vec3 spec;
	col += albedo * lampLight(vWorld, n, spec, 24.0) * 0.6 + spec * 0.08;
	gl_FragColor = vec4(applyFog(col, vDist), 1.0);
}`;

/* ───────────────────────── Дорога ───────────────────────── */

const roadVert = /* glsl */ `
varying vec3 vWorld;
varying float vDist;
void main() {
	vec4 world = modelMatrix * vec4(position, 1.0);
	vWorld = world.xyz;
	vec4 mv = viewMatrix * world;
	vDist = -mv.z;
	gl_Position = projectionMatrix * mv;
}`;

const roadFrag = /* glsl */ `
${noise2D}
${lighting}
uniform float uCross; // 0 — главная улица (вдоль z), 1 — поперечная (вдоль x)
uniform float uWetGain;
varying vec3 vWorld;
varying float vDist;
void main() {
	// p.x — поперёк дороги, p.y — вдоль; c — координата перекрёстка вдоль дороги
	vec2 p = uCross > 0.5 ? vec2(vWorld.z - (${CROSS_Z.toFixed(1)}), vWorld.x) : vWorld.xz;
	float c = uCross > 0.5 ? 0.0 : ${CROSS_Z.toFixed(1)};
	// В самом перекрёстке рисует главная дорога — поперечная там не нужна
	if (uCross > 0.5 && abs(vWorld.x) < ${ROAD_HALF.toFixed(1)}) discard;
	float ax = abs(p.x);
	float inX = 1.0 - step(${ROAD_HALF.toFixed(1)}, abs(p.y - c)); // внутри перекрёстка
	vec3 asphalt = vec3(0.012, 0.013, 0.016) * (0.8 + 0.4 * vnoise(p * 3.0));
	// Колеи от машин: в каждой полосе две, слегка виляют вдоль улицы
	float side = p.x > 0.0 ? 1.0 : -1.0;
	float wob = (vnoise(vec2(p.y * 0.035, side * 7.0)) - 0.5) * 0.7;
	float lx = ax - 3.2 - wob; // от центра полосы
	float rutD = min(abs(lx - 0.8), abs(lx + 0.8));
	float rut = 1.0 - smoothstep(0.15, 0.32, rutD);
	// У перекрёстка колеи растворяются: там колёса месят снег со всех сторон
	float nearX = 1.0 - smoothstep(${(ROAD_HALF - 1).toFixed(1)}, ${(ROAD_HALF + 5).toFixed(1)}, abs(p.y - c));
	rut *= 1.0 - nearX;
	// Валики слякоти по краям колеи
	float berm = smoothstep(0.2, 0.36, rutD) * (1.0 - smoothstep(0.36, 0.6, rutD)) * (1.0 - nearX);
	// Укатанный снег поверх асфальта: у бордюров плотнее, местами проплешины
	float cover = 0.6 + 0.4 * smoothstep(4.6, 7.2, ax);
	cover *= smoothstep(0.22, 0.55, fbm2(p * 0.32) + 0.3 + 0.25 * smoothstep(5.0, 7.4, ax));
	cover = clamp(cover * (1.0 - rut * 0.97) + berm * 0.35, 0.0, 1.0);
	// Перемешанная колёсами слякоть: пятна мокрого асфальта без чётких линий
	float churn = smoothstep(0.42, 0.62, fbm2(vWorld.xz * 0.55 + 3.7));
	cover = mix(cover, 0.75 * (1.0 - churn) + 0.15, nearX);
	float slush = cover;
	// Грязный укатанный снег — темнее чистого, чтобы дорога не спорила с кадром
	vec3 snowRoad = vec3(0.2, 0.21, 0.23) * (0.85 + 0.3 * vnoise(p * 1.7));
	vec3 albedo = mix(asphalt, snowRoad, cover);
	// Мокро: в колеях и на проплешинах асфальта
	float wet = clamp(rut + (1.0 - cover) * 0.7, 0.0, 1.0);
	wet = mix(wet, churn * 0.8, nearX);
	// Разметка еле видна сквозь грязь; в самом перекрёстке осевой нет
	float dash = step(ax, 0.1) * step(0.5, fract(p.y / 6.0)) * (1.0 - slush) * (1.0 - inX);
	albedo += vec3(0.04) * dash;
	// «Зебра» перед перекрёстком с обеих сторон
	float zebraBand = 1.0 - smoothstep(1.4, 1.6, abs(abs(p.y - c) - ${(ROAD_HALF + 2.4).toFixed(1)}));
	float zebra = zebraBand * step(0.5, fract(p.x / 1.1)) * step(ax, 6.6);
	albedo = mix(albedo, vec3(0.2, 0.21, 0.22), zebra * (1.0 - slush * 0.7));

	vec3 n = vec3(0.0, 1.0, 0.0);
	vec3 col = albedo * (vec3(0.02, 0.024, 0.035) + vec3(0.04, 0.05, 0.075) * 0.6);
	vec3 spec;
	vec3 diff = lampLight(vWorld, n, spec, 60.0);
	col += albedo * diff + spec * wet * 0.35;
	// Отражения фонарей и светофоров в мокром асфальте — вытянутые дорожки
	col += wetReflections(vWorld) * wet * uWetGain;
	gl_FragColor = vec4(applyFog(col, vDist), 1.0);
}`;

/* ───────────────────────── Светофоры перекрёстка ───────────────────────── */

/** Углы перекрёстка: ночью светофоры мигают жёлтым */
const CORNERS: [number, number][] = [
	[-(ROAD_HALF + 1.2), CROSS_Z + ROAD_HALF + 1.4],
	[ROAD_HALF + 1.2, CROSS_Z + ROAD_HALF + 1.4],
	[-(ROAD_HALF + 1.2), CROSS_Z - ROAD_HALF - 1.4],
	[ROAD_HALF + 1.2, CROSS_Z - ROAD_HALF - 1.4],
];

/** Мигающий жёлтый ~0.9 Гц; лампа накаливания разгорается и гаснет не мгновенно */
function blinkLevel(time: number) {
	const ph = (time * 0.9) % 1;
	return (
		THREE.MathUtils.smoothstep(ph, 0, 0.08) *
		(1 - THREE.MathUtils.smoothstep(ph, 0.5, 0.64))
	);
}

/**
 * Состояние светофоров. «На перекрёстке твоих мыслей на мне — запрет»:
 * со слова «перекрёстке» жёлтый перестаёт мигать и разгорается красный,
 * к «запрет» — на полной яркости; держится и уступает жёлтому обратно.
 */
function signalState(clockTime: number) {
	const ft = filmTime();
	const start = cueTime(sceneState.cues.banStart);
	const peak = cueTime(sceneState.cues.banPeak);
	const red =
		THREE.MathUtils.smoothstep(ft, start, peak) *
		(1 - THREE.MathUtils.smoothstep(ft, peak + 4, peak + 7));
	// Как только загорается красный — жёлтый обрывается, цвета не смешиваются
	return { amber: red > 0.01 ? 0 : blinkLevel(clockTime), red };
}

const AMBER = new THREE.Color(1.0, 0.62, 0.12);
const RED = new THREE.Color(1.0, 0.02, 0.01);

const glowVert = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const glowFrag = /* glsl */ `
uniform float uLevel;
uniform vec3 uColor;
uniform float uSpread; // больше — шире и мягче ореол
varying vec2 vUv;
void main() {
	float d = length(vUv - 0.5);
	// Мягкий ореол с ограниченным ядром: без пересвета цвет остаётся своим
	// (яркое ядро тонмаппинг выбеливает в розово-белое)
	float g = min(exp(-d * 9.0 / uSpread), 0.55) * uLevel;
	// К краю плоскости — строго в ноль, иначе виден квадрат
	g *= 1.0 - smoothstep(0.28, 0.5, d);
	gl_FragColor = vec4(uColor * g * 1.4, 1.0);
}`;

function TrafficLights() {
	const amber = useMemo(
		() => new THREE.MeshBasicMaterial({ toneMapped: false }),
		[],
	);
	const red = useMemo(
		() => new THREE.MeshBasicMaterial({ toneMapped: false }),
		[],
	);
	const green = useMemo(
		() =>
			new THREE.MeshBasicMaterial({
				color: new THREE.Color(0.01, 0.04, 0.025),
			}),
		[],
	);
	const body = useMemo(
		() => new THREE.MeshBasicMaterial({ color: "#0b0c0e" }),
		[],
	);
	const glowU = useMemo(
		() => ({
			uLevel: { value: 0 },
			uColor: { value: AMBER },
			uSpread: { value: 1 },
		}),
		[],
	);
	const redGlowU = useMemo(
		// Красный ореол — своя основа: чистый красный, шире и мягче жёлтого
		() => ({
			uLevel: { value: 0 },
			uColor: { value: RED },
			uSpread: { value: 1.4 },
		}),
		[],
	);
	const cue = useControls("по тексту", {
		ban: { value: 1, min: 0, max: 2, step: 0.01, label: "«запрет»: красный" },
	});
	useFrame(({ clock }) => {
		const { amber: v, red: r0 } = signalState(clock.elapsedTime);
		const r = r0 * cue.ban;
		glowU.uLevel.value = v;
		amber.color.setRGB(0.04 + 4.2 * v, 0.025 + 2.3 * v, 0.004 + 0.25 * v);
		// Ярко: заметно выше порога bloom
		redGlowU.uLevel.value = r * 1.25;
		// Линза: глубокий красный без пересвета (иначе тонмаппинг делает её розовой)
		red.color.setRGB(0.06 + 2.6 * r, 0.012 + 0.03 * r, 0.01 + 0.015 * r);
	});
	return (
		<group>
			{CORNERS.map(([x, z]) => (
				<group key={`${x}:${z}`} position={[x, 0, z]}>
					<mesh position={[0, 2.1, 0]} material={body}>
						<boxGeometry args={[0.14, 4.2, 0.14]} />
					</mesh>
					<mesh position={[0, 4.55, 0]} material={body}>
						<boxGeometry args={[0.34, 1.0, 0.3]} />
					</mesh>
					{/* Линзы торчат с обеих сторон корпуса — видно с любой стороны */}
					<mesh position={[0, 4.86, 0]} material={red}>
						<sphereGeometry args={[0.17, 12, 8]} />
					</mesh>
					<Billboard position={[0, 4.86, 0]}>
						<mesh renderOrder={5}>
							<planeGeometry args={[4.4, 4.4]} />
							<shaderMaterial
								args={[
									{
										vertexShader: glowVert,
										fragmentShader: glowFrag,
										uniforms: redGlowU,
									},
								]}
								transparent
								depthWrite={false}
								blending={THREE.AdditiveBlending}
							/>
						</mesh>
					</Billboard>
					<mesh position={[0, 4.55, 0]} material={amber}>
						<sphereGeometry args={[0.17, 12, 8]} />
					</mesh>
					{/* Ореол, чтобы мигание было видно издалека */}
					<Billboard position={[0, 4.55, 0]}>
						<mesh renderOrder={5}>
							<planeGeometry args={[2.6, 2.6]} />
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
					<mesh position={[0, 4.24, 0]} material={green}>
						<sphereGeometry args={[0.13, 12, 8]} />
					</mesh>
				</group>
			))}
		</group>
	);
}

export function Street() {
	const s = useControls("улица", {
		lampGain: { value: 1, min: 0, max: 3, step: 0.01, label: "фонари" },
		bump: { value: 0.6, min: 0, max: 2, step: 0.01, label: "рельеф снега" },
		wet: {
			value: 0.5,
			min: 0,
			max: 3,
			step: 0.05,
			label: "отражения на мокром",
		},
	});

	const shared = useMemo(
		() => ({
			// Живые яркости (мерцание считает StreetLamps)
			uLamps: { value: LAMPS_LIVE },
			uLampCols: { value: LAMP_COLORS },
			uLampGain: { value: 1 },
			uWetGain: { value: 0.5 },
			uSignals: {
				value: CORNERS.map(([x, z]) => new THREE.Vector3(x, 4.55, z)),
			},
			uSignal: { value: 0 },
			uSignalCol: { value: AMBER.clone() },
			uFog: { value: FOG_COLOR },
			uFogDensity: { value: FOG_DENSITY },
		}),
		[],
	);
	const snowU = useMemo(() => ({ ...shared, uBump: { value: 0.6 } }), [shared]);
	const mainRoadU = useMemo(
		() => ({ ...shared, uCross: { value: 0 } }),
		[shared],
	);
	const crossRoadU = useMemo(
		() => ({ ...shared, uCross: { value: 1 } }),
		[shared],
	);

	useFrame(({ clock }) => {
		const t = clock.elapsedTime;
		shared.uLampGain.value = s.lampGain;
		shared.uWetGain.value = s.wet;
		// Пятна света на земле: мигающий жёлтый или яркий красный «запрет»
		const sig = signalState(t);
		// Пятна на земле — либо жёлтые, либо чисто красные, без смешивания
		shared.uSignal.value = sig.red > 0.01 ? sig.red * 1.6 : sig.amber;
		shared.uSignalCol.value.copy(sig.red > 0.01 ? RED : AMBER);
		snowU.uBump.value = s.bump;
	});

	const snowGeo = useMemo(() => {
		const g = new THREE.PlaneGeometry(300, 620, 150, 310);
		g.rotateX(-Math.PI / 2);
		return g;
	}, []);

	return (
		<group>
			<mesh position={[0, 0, -190]} rotation-x={-Math.PI / 2}>
				<planeGeometry args={[ROAD_HALF * 2, 620]} />
				<shaderMaterial
					args={[
						{
							vertexShader: roadVert,
							fragmentShader: roadFrag,
							uniforms: mainRoadU,
						},
					]}
				/>
			</mesh>
			{/* Поперечная улица перекрёстка (1:48) */}
			<mesh position={[0, 0.001, CROSS_Z]} rotation-x={-Math.PI / 2}>
				<planeGeometry args={[600, ROAD_HALF * 2]} />
				<shaderMaterial
					args={[
						{
							vertexShader: roadVert,
							fragmentShader: roadFrag,
							uniforms: crossRoadU,
						},
					]}
				/>
			</mesh>
			<TrafficLights />
			{[-1, 1].map((side) => (
				<mesh
					key={side}
					geometry={snowGeo}
					position={[side * (7.4 + 150), 0, -190]}
					frustumCulled={false}
				>
					<shaderMaterial
						args={[
							{
								vertexShader: snowVert,
								fragmentShader: snowFrag,
								uniforms: snowU,
							},
						]}
					/>
				</mesh>
			))}
			<StreetLamps />
		</group>
	);
}
