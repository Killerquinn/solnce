import { useFrame, useThree } from "@react-three/fiber";
import {
	Bloom,
	EffectComposer,
	GodRays,
	ToneMapping,
} from "@react-three/postprocessing";
import { folder, useControls } from "leva";
import {
	type BloomEffect,
	type GodRaysEffect,
	KernelSize,
	ToneMappingMode,
} from "postprocessing";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { audio } from "../audio";
import { shared, sunFx, sunStore } from "../shared";
import { FearEffect } from "./FearEffect";

/** Телефоны и планшеты: держим разрешение пониже — у мобильных GPU меньше запаса */
const IS_TOUCH =
	typeof window !== "undefined" &&
	window.matchMedia("(pointer: coarse)").matches;

/** Значения по умолчанию — «старая камера», крутятся в панели leva. */
function useFearControls() {
	return useControls("пост-обработка", {
		плёнка: folder({
			grain: { value: 0.08, min: 0, max: 0.6, step: 0.01, label: "зерно" },
			grainLight: {
				value: 0.7,
				min: 0,
				max: 3,
				step: 0.05,
				label: "зерно на свету",
			},
			grainFps: {
				value: 24,
				min: 6,
				max: 60,
				step: 1,
				label: "кадров/с зерна",
			},
		}),
		цвет: folder({
			desaturation: {
				value: 0.7,
				min: 0,
				max: 1,
				step: 0.01,
				label: "десатурация",
			},
			keepRed: {
				value: 0.85,
				min: 0,
				max: 1,
				step: 0.01,
				label: "сохранять красный",
			},
			shadowTint: { value: "#7f9a8a", label: "оттенок теней" },
			tintAmount: {
				value: 0.55,
				min: 0,
				max: 1,
				step: 0.01,
				label: "сила оттенка",
			},
			blackCrush: {
				value: 0.0,
				min: 0,
				max: 0.2,
				step: 0.005,
				label: "чёрные",
			},
			contrast: {
				value: 1.08,
				min: 0.6,
				max: 2,
				step: 0.01,
				label: "контраст",
			},
		}),
		оптика: folder({
			vignette: { value: 0.95, min: 0, max: 1, step: 0.01, label: "виньетка" },
			vignetteSize: {
				value: 0.95,
				min: 0.5,
				max: 1.4,
				step: 0.01,
				label: "радиус виньетки",
			},
			aberration: {
				value: 0.035,
				min: 0,
				max: 0.15,
				step: 0.001,
				label: "аберрация",
			},
			soft: { value: 0.45, min: 0, max: 1, step: 0.01, label: "мягкость" },
			bloom: { value: 0.35, min: 0, max: 2, step: 0.01, label: "bloom" },
			bloomThreshold: {
				value: 0.82,
				min: 0.3,
				max: 1,
				step: 0.01,
				label: "порог bloom",
			},
		}),
		нестабильность: folder({
			flicker: { value: 0.15, min: 0, max: 1, step: 0.01, label: "мерцание" },
			flickerRate: {
				value: 0.08,
				min: 0,
				max: 2,
				step: 0.01,
				label: "частота мерцания",
			},
			jitter: {
				value: 0.6,
				min: 0,
				max: 3,
				step: 0.05,
				label: "дрожание, пикс",
			},
		}),
		VHS: folder({
			scanlines: {
				value: 0.12,
				min: 0,
				max: 0.6,
				step: 0.01,
				label: "сканлайны",
			},
			vhsStrength: {
				value: 0.7,
				min: 0,
				max: 1.5,
				step: 0.01,
				label: "полоса",
			},
			vhsRate: {
				value: 0.06,
				min: 0,
				max: 1,
				step: 0.01,
				label: "частота полосы",
			},
		}),
	});
}

export function Effects() {
	const c = useFearControls();
	const bloom = useRef<BloomEffect>(null);
	const godRays = useRef<GodRaysEffect>(null);
	// Меш солнца появляется после монтирования неба; до этого GodRays не подключаем
	const sun = useSyncExternalStore(sunStore.subscribe, sunStore.get);
	const rays = useControls("солнце", {
		density: { value: 0.96, min: 0.5, max: 1, step: 0.005, label: "density" },
		decay: { value: 0.9, min: 0.7, max: 1, step: 0.005, label: "decay" },
		weight: { value: 0.3, min: 0, max: 1.5, step: 0.01, label: "weight" },
		exposure: { value: 0.22, min: 0, max: 1.5, step: 0.01, label: "exposure" },
		samples: { value: 60, min: 15, max: 120, step: 1, label: "samples" },
		clampMax: { value: 1, min: 0.2, max: 2, step: 0.05, label: "clampMax" },
	});
	const setDpr = useThree((s) => s.setDpr);

	// Кривая «прояснения»: по ходу фильма разрешение растёт, зерно и виньетка слабеют
	const k = useControls("резкость", {
		startScale: {
			value: 0.5,
			min: 0.15,
			max: 1,
			step: 0.01,
			label: "разрешение в начале",
		},
		endScale: {
			value: 1,
			min: 0.15,
			max: 1,
			step: 0.01,
			label: "разрешение у солнца",
		},
		from: { value: 0.05, min: 0, max: 1, step: 0.01, label: "начало перехода" },
		to: { value: 0.95, min: 0, max: 1, step: 0.01, label: "конец перехода" },
		curve: { value: 1.6, min: 0.3, max: 4, step: 0.05, label: "кривая" },
		grainEnd: {
			value: 0.3,
			min: 0,
			max: 1,
			step: 0.01,
			label: "зерно в конце",
		},
		vignetteEnd: {
			value: 0.45,
			min: 0,
			max: 1,
			step: 0.01,
			label: "виньетка в конце",
		},
	});
	const dprRef = useRef(0);

	const [fear] = useState(() => new FearEffect(c));
	useEffect(() => () => fear.dispose(), [fear]);
	useEffect(() => {
		fear.params = c;
	}, [fear, c]);

	useFrame(() => {
		const span = Math.max(0.001, k.to - k.from);
		const e =
			Math.min(1, Math.max(0, (shared.progress - k.from) / span)) ** k.curve;
		// Низкое разрешение: сцена рендерится в долю CSS-пикселей, канвас растягивается
		// без сглаживания (image-rendering: pixelated). Шаг 0.05 — чтобы не пересоздавать
		// буферы каждый кадр.
		// Чистый кадр после последнего аккорда — полное разрешение экрана, без пикселей
		const dpr =
			shared.clean > 0.5
				? Math.min(window.devicePixelRatio, IS_TOUCH ? 1.5 : 2)
				: Math.round(
						Math.min(
							k.startScale + (k.endScale - k.startScale) * e,
							IS_TOUCH ? 0.8 : 1,
						) * 20,
					) / 20;
		if (dpr !== dprRef.current) {
			dprRef.current = dpr;
			setDpr(dpr);
		}
		fear.grainMul = 1 + (k.grainEnd - 1) * e;
		fear.vignetteMul = 1 + (k.vignetteEnd - 1) * e;
		if (bloom.current) {
			bloom.current.intensity =
				c.bloom * (1 + audio.level * 0.8 + shared.warp * 0.6);
			bloom.current.luminanceMaterial.threshold = c.bloomThreshold;
		}
		// Аберрация: гиперпрыжок + резкий пинок на сильных долях + взрыв на входе
		fear.extraAberration =
			shared.warp * 0.06 +
			audio.bass * 0.01 +
			audio.kick * 0.05 +
			shared.boost * 0.08;
		fear.pull = shared.pull;

		fear.flash = shared.flash;
		fear.clean = shared.clean;
		// Объёмные лучи включаются плавно, когда камера подлетает к солнцу
		if (godRays.current) {
			godRays.current.blendMode.opacity.value = sunFx(shared.progress);
		}
	});

	return (
		// mergeMode="none": каждый эффект — свой проход, чтобы FearEffect
		// получил кадр уже со свечением и тонмаппингом.
		// autoClear={false} — требование GodRays: иначе неверно перекрываются лучи.
		<EffectComposer multisampling={0} mergeMode="none" autoClear={false}>
			<Bloom
				ref={bloom}
				mipmapBlur
				luminanceThreshold={0.82}
				luminanceSmoothing={0.1}
				intensity={0.35}
				radius={0.6}
			/>
			{sun ? (
				<GodRays
					ref={godRays}
					sun={sun}
					opacity={0}
					density={rays.density}
					decay={rays.decay}
					weight={rays.weight}
					exposure={rays.exposure}
					samples={rays.samples}
					clampMax={rays.clampMax}
					blur
					kernelSize={KernelSize.SMALL}
					resolutionScale={0.5}
				/>
			) : null}
			<ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
			<primitive object={fear} />
		</EffectComposer>
	);
}
