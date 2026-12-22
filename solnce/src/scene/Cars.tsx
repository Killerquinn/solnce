import { useFrame } from "@react-three/fiber";
import { useControls } from "leva";
import { type RefObject, useMemo, useRef } from "react";
import * as THREE from "three";
import { audio } from "../audio";
import { rng, shared } from "../shared";
import { LAMPS } from "./lamps";
import { CROSS_TIME, CROSS_Z } from "./layout";

/*
 * Старые угловатые седаны из примитивов. Машин фиксированное число,
 * новых не появляется: положение каждой — функция «времени фильма»
 * (прогресс × длительность трека), поэтому в одном и том же моменте
 * сцены машины всегда стоят на одних и тех же местах.
 */

const TRACK_FALLBACK = 230;

type CarSpec = {
	/** +1 — едет от камеры (правая полоса), −1 — навстречу.
	 *  Для поперечной улицы: +1 — вправо (+x), −1 — влево */
	dir: 1 | -1;
	z0: number;
	/** Машина поперечной улицы: секунда трека, когда она в центре перекрёстка */
	crossAt?: number;
	speedMul: number;
	color: string;
	plate: string;
};

const PAINT = [
	"#5a1f1f",
	"#c3b48a",
	"#2b3a4f",
	"#6b6f73",
	"#2f4a37",
	"#8a8370",
	"#3d2b46",
	"#7a4a2a",
];

/** Литовский номер старого образца: три буквы и три цифры. */
function plateText(r: () => number) {
	const L = "ABCDEFGHIJKLMNOPRSTUVZ";
	const pick = () => L[Math.floor(r() * L.length)];
	const num = String(Math.floor(r() * 1000)).padStart(3, "0");
	return `${pick()}${pick()}${pick()} ${num}`;
}

function makeCars(): CarSpec[] {
	const r = rng(1991);
	// Попутные стартуют рядом с камерой и уходят в туман,
	// встречные выныривают из глубины улицы и проезжают мимо
	const away = [26, -30, -95, -170];
	const toward = [-140, -260, -380];
	const cars: CarSpec[] = [];
	for (const z0 of away) {
		cars.push({
			dir: 1,
			z0,
			speedMul: 0.7 + r() * 0.45,
			color: PAINT[Math.floor(r() * PAINT.length)],
			plate: plateText(r),
		});
	}
	for (const z0 of toward) {
		cars.push({
			dir: -1,
			z0,
			speedMul: 0.75 + r() * 0.4,
			color: PAINT[Math.floor(r() * PAINT.length)],
			plate: plateText(r),
		});
	}
	// Поперечная улица: две машины проезжают перекрёсток прямо перед камерой
	// (камера в его центре в 1:48). Правостороннее движение: вправо (+x) —
	// по полосе z+3.2, влево (−x) — по z−3.2.
	for (const [dir, at] of [
		[1, CROSS_TIME - 7],
		[-1, CROSS_TIME - 2],
	] as const) {
		cars.push({
			dir,
			z0: CROSS_Z + dir * 3.2,
			crossAt: at,
			speedMul: 1.6,
			color: PAINT[Math.floor(r() * PAINT.length)],
			plate: plateText(r),
		});
	}
	return cars;
}

/** Номерной знак на canvas: белый фон, чёрные символы, синяя полоса EU с LT. */
function plateTexture(text: string) {
	const c = document.createElement("canvas");
	c.width = 256;
	c.height = 56;
	const g = c.getContext("2d");
	if (!g) return new THREE.Texture();
	g.fillStyle = "#f1f1ec";
	g.fillRect(0, 0, 256, 56);
	g.strokeStyle = "#111";
	g.lineWidth = 3;
	g.strokeRect(1.5, 1.5, 253, 53);
	g.fillStyle = "#1f3f9a";
	g.fillRect(3, 3, 30, 50);
	g.fillStyle = "#f3d21b";
	for (let i = 0; i < 12; i++) {
		const a = (i / 12) * Math.PI * 2;
		g.beginPath();
		g.arc(18 + Math.cos(a) * 8, 19 + Math.sin(a) * 8, 1.4, 0, Math.PI * 2);
		g.fill();
	}
	g.fillStyle = "#fff";
	g.font = "bold 14px Arial, sans-serif";
	g.textAlign = "center";
	g.textBaseline = "alphabetic";
	g.fillText("LT", 18, 48);
	g.fillStyle = "#111";
	g.font = 'bold 38px "Arial Narrow", Arial, sans-serif';
	g.textBaseline = "middle";
	g.fillText(text, 146, 30);
	const tex = new THREE.CanvasTexture(c);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	return tex;
}

/* Общие геометрии (длина машины вдоль +x, перед — +x) */

function extrude(points: [number, number][], width: number) {
	const shape = new THREE.Shape(
		points.map(([x, y]) => new THREE.Vector2(x, y)),
	);
	const g = new THREE.ExtrudeGeometry(shape, {
		depth: width,
		bevelEnabled: false,
	});
	g.translate(0, 0, -width / 2);
	return g;
}

function useCarGeometry() {
	return useMemo(() => {
		// Нижний кузов: багажник, длинный капот, рубленые торцы
		const body = extrude(
			[
				[-2.15, 0.3],
				[2.12, 0.3],
				[2.16, 0.52],
				[2.12, 0.8],
				[1.05, 0.88],
				[-1.4, 0.9],
				[-2.1, 0.86],
				[-2.16, 0.62],
			],
			1.68,
		);
		// Стеклянная «будка» — уже кузова, наклонные стойки
		const cabin = extrude(
			[
				[-1.38, 0.88],
				[1.08, 0.87],
				[0.5, 1.33],
				[-0.82, 1.34],
			],
			1.46,
		);
		const roof = new THREE.BoxGeometry(1.36, 0.05, 1.48);
		roof.translate(-0.16, 1.355, 0);
		const bumper = new THREE.BoxGeometry(0.12, 0.16, 1.72);
		const wheel = new THREE.CylinderGeometry(0.31, 0.31, 0.2, 14);
		wheel.rotateX(Math.PI / 2);
		const lamp = new THREE.BoxGeometry(0.03, 0.15, 0.34);
		const plate = new THREE.PlaneGeometry(0.52, 0.11);
		// Пятно фар на дороге перед машиной
		const beam = new THREE.PlaneGeometry(12, 5);
		beam.rotateX(-Math.PI / 2);
		beam.translate(8.2, 0.04, 0);
		return { body, cabin, roof, bumper, wheel, lamp, plate, beam };
	}, []);
}

const beamVert = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const beamFrag = /* glsl */ `
uniform float uIntensity;
varying vec2 vUv;
void main() {
	// Эллипс света, ярче ближе к машине (uv.x = 0 — у бампера)
	vec2 p = vec2(vUv.x, (vUv.y - 0.5) * 2.0);
	float a = (1.0 - smoothstep(0.0, 1.0, length(vec2(p.x * 0.9 - 0.15, p.y * (0.8 + 0.6 * (1.0 - p.x)))))) * (1.0 - p.x * 0.6);
	gl_FragColor = vec4(vec3(1.0, 0.93, 0.78) * a * uIntensity, 1.0);
}`;

function Car({
	spec,
	geo,
	beamU,
}: {
	spec: CarSpec;
	geo: ReturnType<typeof useCarGeometry>;
	beamU: { uIntensity: { value: number } };
}) {
	const paint = useMemo(
		() =>
			new THREE.MeshStandardMaterial({
				color: spec.color,
				roughness: 0.45,
				metalness: 0.35,
			}),
		[spec.color],
	);
	const plateMat = useMemo(
		() =>
			new THREE.MeshBasicMaterial({
				map: plateTexture(spec.plate),
				color: new THREE.Color(0.55, 0.55, 0.55),
			}),
		[spec.plate],
	);
	const wheels = useRef<THREE.Group>(null);
	return (
		<group userData={{ spec, wheels }}>
			<mesh geometry={geo.body} material={paint} />
			<mesh geometry={geo.cabin}>
				<meshStandardMaterial
					color="#07090c"
					roughness={0.15}
					metalness={0.6}
				/>
			</mesh>
			<mesh geometry={geo.roof} material={paint} />
			{[2.2, -2.2].map((x) => (
				<mesh key={x} geometry={geo.bumper} position={[x, 0.42, 0]}>
					<meshStandardMaterial color="#1a1b1d" roughness={0.6} />
				</mesh>
			))}
			<group ref={wheels}>
				{[
					[1.35, 0.8],
					[1.35, -0.8],
					[-1.35, 0.8],
					[-1.35, -0.8],
				].map(([x, z]) => (
					<mesh key={`${x}${z}`} geometry={geo.wheel} position={[x, 0.31, z]}>
						<meshStandardMaterial color="#0d0d0e" roughness={0.9} />
					</mesh>
				))}
			</group>
			{/* Фары — прямоугольные, как у машин тех лет */}
			{[0.56, -0.56].map((z) => (
				<mesh key={`h${z}`} geometry={geo.lamp} position={[2.17, 0.64, z]}>
					<meshBasicMaterial
						color={[6, 5.4, 4.2]}
						toneMapped={false}
						fog={false}
					/>
				</mesh>
			))}
			{[0.58, -0.58].map((z) => (
				<mesh
					key={`t${z}`}
					geometry={geo.lamp}
					position={[-2.17, 0.7, z]}
					scale={[1, 1, 1.2]}
				>
					<meshBasicMaterial
						color={[4, 0.18, 0.1]}
						toneMapped={false}
						fog={false}
					/>
				</mesh>
			))}
			<mesh
				geometry={geo.plate}
				material={plateMat}
				position={[2.235, 0.42, 0]}
				rotation-y={Math.PI / 2}
			/>
			<mesh
				geometry={geo.plate}
				material={plateMat}
				position={[-2.235, 0.66, 0]}
				rotation-y={-Math.PI / 2}
			/>
			<mesh geometry={geo.beam}>
				<shaderMaterial
					args={[
						{
							vertexShader: beamVert,
							fragmentShader: beamFrag,
							uniforms: beamU,
						},
					]}
					transparent
					depthWrite={false}
					blending={THREE.AdditiveBlending}
				/>
			</mesh>
		</group>
	);
}

export function Cars() {
	const cars = useMemo(() => makeCars(), []);
	const geo = useCarGeometry();
	const root = useRef<THREE.Group>(null);
	const c = useControls("машины", {
		show: { value: true, label: "показывать" },
		speed: { value: 4.5, min: 0, max: 20, step: 0.1, label: "скорость, м/с" },
		beams: { value: 0.35, min: 0, max: 1.5, step: 0.01, label: "свет фар" },
	});
	const beamU = useMemo(() => ({ uIntensity: { value: 0.35 } }), []);

	useFrame(() => {
		beamU.uIntensity.value = c.beams;
		if (!root.current) return;
		root.current.visible = c.show;
		const dur = Number.isFinite(audio.el.duration)
			? audio.el.duration
			: TRACK_FALLBACK;
		const t = shared.progress * dur;
		for (const child of root.current.children) {
			const { spec, wheels } = child.userData as {
				spec: CarSpec;
				wheels: RefObject<THREE.Group>;
			};
			let dist: number;
			if (spec.crossAt !== undefined) {
				// Поперёк: привязка к моменту проезда центра перекрёстка
				dist = c.speed * spec.speedMul * (t - spec.crossAt);
				child.position.set(spec.dir * dist, 0, spec.z0);
				child.rotation.y = spec.dir > 0 ? 0 : Math.PI;
			} else {
				dist = c.speed * spec.speedMul * t;
				child.position.set(spec.dir * 3.2, 0, spec.z0 - spec.dir * dist);
				// Длина вдоль +x → разворот: попутные смотрят в −z, встречные в +z
				child.rotation.y = spec.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
			}
			// Колёса крутятся ровно на пройденный путь
			wheels.current?.children.forEach((w) => {
				w.rotation.z = -dist / 0.31;
			});
		}
	});

	return (
		<>
			{/* Свет только для машин (остальная сцена на своих шейдерах) */}
			<hemisphereLight args={["#56627a", "#141416", 2.2]} />
			<directionalLight
				position={[-50, 55, -60]}
				intensity={1.4}
				color="#9fb2d0"
			/>
			{LAMPS.filter((l) => l.w > 0).map((l) => (
				<pointLight
					key={`${l.x}:${l.z}`}
					position={[l.x * 0.85, l.y - 0.4, l.z]}
					color="#ffaa66"
					intensity={60 * l.w}
					distance={22}
					decay={2}
				/>
			))}
			<group ref={root}>
				{cars.map((spec) => (
					<Car key={spec.plate} spec={spec} geo={geo} beamU={beamU} />
				))}
			</group>
		</>
	);
}
