import { useFrame } from "@react-three/fiber";
import { useControls } from "leva";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { noise2D } from "./glsl";

/** Облачный слой между крышами и небом: камера проходит его насквозь. */
export const CLOUD_BOTTOM = 44;
export const CLOUD_TOP = 72;
const LAYERS = 8;

const layerVert = /* glsl */ `
varying vec3 vWorld;
void main() {
	vec4 world = modelMatrix * vec4(position, 1.0);
	vWorld = world.xyz;
	gl_Position = projectionMatrix * viewMatrix * world;
}`;

const layerFrag = /* glsl */ `
${noise2D}
uniform float uLayer;      // 0 — низ слоя, 1 — верх
uniform float uCoverage;
uniform float uDensity;
uniform float uTime;
uniform vec3 uCenter;
varying vec3 vWorld;
void main() {
	vec2 p = vWorld.xz;
	vec2 drift = vec2(uTime * 0.6, uTime * 0.25);
	float d = fbm2((p + drift) * 0.006 + uLayer * 1.7) * 0.65 + fbm2((p - drift) * 0.025 + 9.0) * 0.35;
	float shape = smoothstep(uCoverage, uCoverage + 0.22, d);
	// Середина слоя плотнее краёв
	float profile = 0.35 + 0.65 * sin(uLayer * 3.14159);
	// Не показываем плоскость, когда камера почти в ней (иначе видна «нарезка»)
	float near = smoothstep(0.5, 4.0, abs(cameraPosition.y - vWorld.y));
	float far = 1.0 - smoothstep(450.0, 700.0, length(p - uCenter.xz));
	float a = shape * profile * near * far * uDensity * 0.5;
	// Снизу — тёплое зарево натриевых фонарей, сверху — холодная луна
	vec3 under = vec3(0.11, 0.075, 0.05);
	vec3 top = vec3(0.09, 0.11, 0.15);
	vec3 col = mix(under, top, uLayer) * (0.7 + 0.6 * shape);
	gl_FragColor = vec4(col, a);
}`;

const veilVert = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const veilFrag = /* glsl */ `
${noise2D}
uniform float uInside;
uniform float uTime;
varying vec2 vUv;
void main() {
	float n = fbm2(vUv * 4.0 + vec2(uTime * 0.15, -uTime * 0.4));
	float a = uInside * (0.55 + 0.45 * n);
	gl_FragColor = vec4(vec3(0.1, 0.1, 0.12) * (0.8 + 0.5 * n), a);
}`;

export function Clouds() {
	const c = useControls("облака", {
		coverage: { value: 0.48, min: 0.2, max: 0.9, step: 0.01, label: "разрывы" },
		density: { value: 1, min: 0, max: 2, step: 0.01, label: "плотность" },
	});
	const center = useMemo(() => new THREE.Vector3(0, 0, -110), []);
	const shared = useMemo(
		() => ({
			uCoverage: { value: 0.48 },
			uDensity: { value: 1 },
			uTime: { value: 0 },
			uCenter: { value: center },
		}),
		[center],
	);
	const layers = useMemo(
		() =>
			Array.from({ length: LAYERS }, (_, i) => {
				const k = i / (LAYERS - 1);
				return {
					y: CLOUD_BOTTOM + k * (CLOUD_TOP - CLOUD_BOTTOM),
					uniforms: { ...shared, uLayer: { value: k } },
				};
			}),
		[shared],
	);

	const veil = useRef<THREE.Mesh>(null);
	const veilU = useMemo(
		() => ({ uInside: { value: 0 }, uTime: { value: 0 } }),
		[],
	);

	useFrame(({ camera, clock }) => {
		shared.uCoverage.value = c.coverage;
		shared.uDensity.value = c.density;
		shared.uTime.value = clock.elapsedTime;
		veilU.uTime.value = clock.elapsedTime;
		// Пелена перед камерой, пока она внутри облака
		const y = camera.position.y;
		const inside =
			THREE.MathUtils.smoothstep(y, CLOUD_BOTTOM - 2, CLOUD_BOTTOM + 6) *
			(1 - THREE.MathUtils.smoothstep(y, CLOUD_TOP - 6, CLOUD_TOP + 4));
		veilU.uInside.value = Math.min(0.92, inside * 0.85 * c.density);
		if (veil.current) {
			veil.current.visible = inside > 0.001;
			veil.current.position.copy(camera.position);
			veil.current.quaternion.copy(camera.quaternion);
			veil.current.translateZ(-0.5);
		}
	});

	return (
		<group>
			{layers.map((l) => (
				<mesh
					key={l.y}
					position={[center.x, l.y, center.z]}
					rotation-x={-Math.PI / 2}
					renderOrder={2}
				>
					<planeGeometry args={[1400, 1400]} />
					<shaderMaterial
						args={[
							{
								vertexShader: layerVert,
								fragmentShader: layerFrag,
								uniforms: l.uniforms,
							},
						]}
						transparent
						depthWrite={false}
						side={THREE.DoubleSide}
					/>
				</mesh>
			))}
			<mesh ref={veil} renderOrder={10} frustumCulled={false}>
				<planeGeometry args={[4, 4]} />
				<shaderMaterial
					args={[
						{
							vertexShader: veilVert,
							fragmentShader: veilFrag,
							uniforms: veilU,
						},
					]}
					transparent
					depthWrite={false}
					depthTest={false}
				/>
			</mesh>
		</group>
	);
}
