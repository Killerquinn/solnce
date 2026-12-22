import { useFrame } from "@react-three/fiber";
import { useControls } from "leva";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { FOG_DENSITY } from "../shared";
import {
	ARM_HEAD_Y,
	ARM_REACH,
	GLOBE_COLOR,
	GLOBE_Y,
	LAMP_INFO,
	LAMPS,
	LAMPS_LIVE,
	lampFlicker,
	POLE_X,
	SODIUM_COLOR,
	WIRE_HEAD_Y,
} from "./lamps";

/* Индексы фонарей по типам */
const idx = (kind: string) =>
	LAMP_INFO.flatMap((info, i) => (info.kind === kind ? [i] : []));
const GLOBES = idx("globe");
const ARMS = idx("arm");
const WIRES = idx("wire");
/** Натриевые (кронштейн + трос) — у них конус света */
const SODIUM = [...ARMS, ...WIRES];

/* ───────────────────────── Геометрия из примитивов ───────────────────────── */

/** Столб с кронштейном: труба и изогнутая дуга к дороге (кронштейн смотрит в −x) */
function armPoleGeometry() {
	const pole = new THREE.CylinderGeometry(0.07, 0.095, 9.4, 10);
	pole.translate(0, 4.7, 0);
	const curve = new THREE.CubicBezierCurve3(
		new THREE.Vector3(0, 9.2, 0),
		new THREE.Vector3(0, 9.9, 0),
		new THREE.Vector3(-0.9, 10.05, 0),
		new THREE.Vector3(-(ARM_REACH - 0.55), ARM_HEAD_Y + 0.17, 0),
	);
	const arm = new THREE.TubeGeometry(curve, 20, 0.045, 6, false);
	return mergeGeometries([pole, arm]);
}

/** Корпус плоского вытянутого светильника («лопатка»), центр — в точке света */
function housingGeometry() {
	const g = new THREE.SphereGeometry(1, 20, 10);
	g.scale(0.78, 0.12, 0.27);
	g.translate(0, 0.1, 0);
	return g;
}

/** Светящийся низ светильника — смотрит вниз */
function lensGeometry() {
	const g = new THREE.CircleGeometry(1, 24);
	g.rotateX(Math.PI / 2);
	g.scale(0.64, 1, 0.2);
	g.translate(0, 0.02, 0);
	return g;
}

/** Столб под шар: прямая труба с маленьким «стаканом» наверху */
function globePoleGeometry() {
	const h = GLOBE_Y - 0.3;
	const pole = new THREE.CylinderGeometry(0.06, 0.085, h, 10);
	pole.translate(0, h / 2, 0);
	const cup = new THREE.CylinderGeometry(0.12, 0.08, 0.14, 12);
	cup.translate(0, h + 0.02, 0);
	return mergeGeometries([pole, cup]);
}

/* ───────────────────────── Свет в тумане ───────────────────────── */

const CONE_H = 9.0;

const coneVert = /* glsl */ `
attribute float aLevel;
varying float vY;
varying float vLevel;
varying vec3 vN;
varying vec3 vView;
varying float vDist;
void main() {
	vY = clamp(-position.y / ${CONE_H.toFixed(1)}, 0.0, 1.0); // 0 — у лампы, 1 — у земли
	vLevel = aLevel;
	vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
	vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
	vView = normalize(cameraPosition - world.xyz);
	vec4 mv = viewMatrix * world;
	vDist = -mv.z;
	gl_Position = projectionMatrix * mv;
}`;

const coneFrag = /* glsl */ `
uniform vec3 uColor;
uniform float uGain;
varying float vY;
varying float vLevel;
varying vec3 vN;
varying vec3 vView;
varying float vDist;
void main() {
	// Объём: плотнее у лампы и в середине конуса, края растворяются
	float edge = pow(abs(dot(normalize(vN), normalize(vView))), 1.6);
	float a = vLevel * uGain * pow(1.0 - vY, 1.4) * edge * 0.11;
	a *= exp(-vDist * ${FOG_DENSITY.toFixed(4)} * 1.4);
	gl_FragColor = vec4(uColor * a, 1.0);
}`;

const haloVert = /* glsl */ `
attribute float aLevel;
attribute float aSize;
attribute vec3 aColor;
varying vec2 vUv;
varying float vA;
varying vec3 vC;
void main() {
	// Спрайт всегда повёрнут к камере
	vec3 center = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
	vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
	vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
	vec4 mv = viewMatrix * vec4(center + (right * position.x + up * position.y) * aSize, 1.0);
	vUv = uv;
	vC = aColor;
	vA = aLevel * exp(-(-mv.z) * ${FOG_DENSITY.toFixed(4)});
	gl_Position = projectionMatrix * mv;
}`;

const haloFrag = /* glsl */ `
uniform float uGain;
varying vec2 vUv;
varying float vA;
varying vec3 vC;
void main() {
	float d = length(vUv - 0.5);
	float g = exp(-d * 7.0) * (1.0 - smoothstep(0.3, 0.5, d));
	gl_FragColor = vec4(vC * g * vA * uGain, 1.0);
}`;

/* ───────────────────────── Компонент ───────────────────────── */

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3();
const _c = new THREE.Color();
const Y = new THREE.Vector3(0, 1, 0);

export function StreetLamps() {
	const c = useControls("фонари", {
		flicker: {
			value: 1,
			min: 0,
			max: 1,
			step: 0.01,
			label: "мерцание (редкое)",
		},
		cones: { value: 1, min: 0, max: 3, step: 0.05, label: "конусы света" },
		halos: { value: 1, min: 0, max: 3, step: 0.05, label: "ореолы" },
	});

	const geo = useMemo(
		() => ({
			armPole: armPoleGeometry(),
			globePole: globePoleGeometry(),
			housing: housingGeometry(),
			lens: lensGeometry(),
			globe: new THREE.SphereGeometry(0.34, 18, 12),
			cone: (() => {
				const g = new THREE.ConeGeometry(3.4, CONE_H, 24, 1, true);
				g.translate(0, -CONE_H / 2, 0); // вершина — в точке света
				g.setAttribute(
					"aLevel",
					new THREE.InstancedBufferAttribute(
						new Float32Array(SODIUM.length),
						1,
					),
				);
				return g;
			})(),
			halo: (() => {
				const g = new THREE.PlaneGeometry(1, 1);
				const n = LAMPS.length;
				const size = new Float32Array(n);
				const color = new Float32Array(n * 3);
				LAMP_INFO.forEach((info, i) => {
					size[i] = info.kind === "globe" ? 3.2 : 2.0;
					const col = info.kind === "globe" ? GLOBE_COLOR : SODIUM_COLOR;
					color.set([col.r, col.g, col.b], i * 3);
				});
				g.setAttribute("aSize", new THREE.InstancedBufferAttribute(size, 1));
				g.setAttribute("aColor", new THREE.InstancedBufferAttribute(color, 3));
				g.setAttribute(
					"aLevel",
					new THREE.InstancedBufferAttribute(new Float32Array(n), 1),
				);
				return g;
			})(),
			wires: (() => {
				// Провисающие тросы поперёк улицы + штанга к светильнику
				const pts: number[] = [];
				for (const i of WIRES) {
					const z = LAMPS[i].z;
					const N = 16;
					const span = 12.5;
					const y = (x: number) => 10.6 - 0.65 * (1 - (x / span) ** 2);
					for (let k = 0; k < N; k++) {
						const x0 = -span + (2 * span * k) / N;
						const x1 = -span + (2 * span * (k + 1)) / N;
						pts.push(x0, y(x0), z, x1, y(x1), z);
					}
					pts.push(0, y(0), z, 0, WIRE_HEAD_Y + 0.22, z);
				}
				const g = new THREE.BufferGeometry();
				g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
				return g;
			})(),
		}),
		[],
	);

	const mats = useMemo(
		() => ({
			metal: new THREE.MeshStandardMaterial({
				color: "#7d838b",
				roughness: 0.55,
				metalness: 0.6,
			}),
			housing: new THREE.MeshStandardMaterial({
				color: "#3a3d42",
				roughness: 0.5,
				metalness: 0.4,
			}),
			glow: new THREE.MeshBasicMaterial({ toneMapped: false }),
			wire: new THREE.LineBasicMaterial({ color: "#15171b" }),
		}),
		[],
	);
	const coneU = useMemo(
		() => ({ uColor: { value: SODIUM_COLOR.clone() }, uGain: { value: 1 } }),
		[],
	);
	const haloU = useMemo(() => ({ uGain: { value: 1 } }), []);

	const armPoles = useRef<THREE.InstancedMesh>(null);
	const globePoles = useRef<THREE.InstancedMesh>(null);
	const housings = useRef<THREE.InstancedMesh>(null);
	const lenses = useRef<THREE.InstancedMesh>(null);
	const globes = useRef<THREE.InstancedMesh>(null);
	const cones = useRef<THREE.InstancedMesh>(null);
	const halos = useRef<THREE.InstancedMesh>(null);

	useLayoutEffect(() => {
		const done = (m: THREE.InstancedMesh | null) => {
			if (!m) return;
			m.instanceMatrix.needsUpdate = true;
			m.computeBoundingSphere();
		};
		// Столбы с кронштейном: кронштейн смотрит к середине дороги
		ARMS.forEach((li, k) => {
			const info = LAMP_INFO[li];
			_q.setFromAxisAngle(Y, info.side > 0 ? 0 : Math.PI);
			_m.compose(_p.set(info.side * POLE_X, 0, LAMPS[li].z), _q, _s);
			armPoles.current?.setMatrixAt(k, _m);
		});
		// Корпуса и стёкла: у кронштейна — вдоль кронштейна, на тросе — вдоль улицы
		SODIUM.forEach((li, k) => {
			const l = LAMPS[li];
			_q.setFromAxisAngle(Y, LAMP_INFO[li].kind === "wire" ? Math.PI / 2 : 0);
			_m.compose(_p.set(l.x, l.y, l.z), _q, _s);
			housings.current?.setMatrixAt(k, _m);
			lenses.current?.setMatrixAt(k, _m);
			_m.makeTranslation(l.x, l.y, l.z);
			cones.current?.setMatrixAt(k, _m);
		});
		GLOBES.forEach((li, k) => {
			const l = LAMPS[li];
			_m.makeTranslation(l.x, 0, l.z);
			globePoles.current?.setMatrixAt(k, _m);
			_m.makeTranslation(l.x, l.y, l.z);
			globes.current?.setMatrixAt(k, _m);
		});
		LAMPS.forEach((l, i) => {
			_m.makeTranslation(l.x, l.y, l.z);
			halos.current?.setMatrixAt(i, _m);
		});
		// Начальные цвета: instanceColor должен существовать до первой отрисовки
		_c.setRGB(0, 0, 0);
		for (let k = 0; k < SODIUM.length; k++) lenses.current?.setColorAt(k, _c);
		for (let k = 0; k < GLOBES.length; k++) globes.current?.setColorAt(k, _c);
		for (const m of [
			armPoles,
			globePoles,
			housings,
			lenses,
			globes,
			cones,
			halos,
		])
			done(m.current);
	}, []);

	useFrame(({ clock }) => {
		const t = clock.elapsedTime;
		coneU.uGain.value = c.cones;
		haloU.uGain.value = c.halos;
		const haloLevel = geo.halo.getAttribute(
			"aLevel",
		) as THREE.InstancedBufferAttribute;
		const coneLevel = geo.cone.getAttribute(
			"aLevel",
		) as THREE.InstancedBufferAttribute;

		// Текущая яркость каждого фонаря (с редким мерцанием) — и для освещения земли
		LAMPS.forEach((l, i) => {
			const level = l.w * lampFlicker(LAMP_INFO[i], t, c.flicker);
			LAMPS_LIVE[i].w = level;
			haloLevel.setX(i, level);
		});
		haloLevel.needsUpdate = true;

		SODIUM.forEach((li, k) => {
			const level = LAMPS_LIVE[li].w;
			coneLevel.setX(k, level);
			// Натриевое стекло; выключенные — тёмные
			if (level > 0) _c.copy(SODIUM_COLOR).multiplyScalar(3.2 * level);
			else _c.setRGB(0.03, 0.03, 0.035);
			lenses.current?.setColorAt(k, _c);
		});
		coneLevel.needsUpdate = true;
		GLOBES.forEach((li, k) => {
			const level = LAMPS_LIVE[li].w;
			// Матовый шар: светится тёплым белым; выключенный — молочное стекло в темноте
			if (level > 0) _c.copy(GLOBE_COLOR).multiplyScalar(2.4 * level);
			else _c.setRGB(0.05, 0.05, 0.055);
			globes.current?.setColorAt(k, _c);
		});
		for (const m of [lenses.current, globes.current]) {
			if (m?.instanceColor) m.instanceColor.needsUpdate = true;
		}
	});

	return (
		<group>
			<instancedMesh
				ref={armPoles}
				args={[geo.armPole, mats.metal, ARMS.length]}
			/>
			<instancedMesh
				ref={globePoles}
				args={[geo.globePole, mats.metal, GLOBES.length]}
			/>
			<instancedMesh
				ref={housings}
				args={[geo.housing, mats.housing, SODIUM.length]}
			/>
			<instancedMesh ref={lenses} args={[geo.lens, mats.glow, SODIUM.length]} />
			<instancedMesh
				ref={globes}
				args={[geo.globe, mats.glow, GLOBES.length]}
			/>
			<lineSegments geometry={geo.wires} material={mats.wire} />
			<instancedMesh
				ref={cones}
				args={[geo.cone, undefined, SODIUM.length]}
				frustumCulled={false}
			>
				<shaderMaterial
					args={[
						{
							vertexShader: coneVert,
							fragmentShader: coneFrag,
							uniforms: coneU,
						},
					]}
					transparent
					depthWrite={false}
					side={THREE.DoubleSide}
					blending={THREE.AdditiveBlending}
				/>
			</instancedMesh>
			<instancedMesh
				ref={halos}
				args={[geo.halo, undefined, LAMPS.length]}
				frustumCulled={false}
			>
				<shaderMaterial
					args={[
						{
							vertexShader: haloVert,
							fragmentShader: haloFrag,
							uniforms: haloU,
						},
					]}
					transparent
					depthWrite={false}
					blending={THREE.AdditiveBlending}
				/>
			</instancedMesh>
		</group>
	);
}
