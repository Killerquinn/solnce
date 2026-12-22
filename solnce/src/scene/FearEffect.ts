import { BlendFunction, Effect, EffectAttribute } from "postprocessing";
import * as THREE from "three";

/**
 * Грязная «камера» в духе хоррора GoldSrc-эпохи — всё в одном проходе:
 * аберрация по краям, мягкое размытие, почти монохромный холодный грейдинг,
 * раздавленные чёрные, мерцание, дрожание кадра, VHS-полоса, сканлайны,
 * тяжёлая виньетка и анимированное зерно.
 *
 * Эффект сам читает inputBuffer (смещённые выборки), поэтому он CONVOLUTION
 * и должен стоять в отдельном проходе после Bloom и тонмаппинга.
 */
const fragment = /* glsl */ `
uniform vec2 uRes;
uniform float uFrame;
uniform float uGrain;
uniform float uGrainLight;
uniform float uDesat;
uniform float uKeepRed;
uniform vec3 uShadowTint;
uniform float uTintAmount;
uniform float uBlack;
uniform float uContrast;
uniform float uVignette;
uniform float uVignetteSize;
uniform float uFlash; // белая вспышка последнего аккорда
uniform float uCA;
uniform float uSoft;
uniform float uFlicker;
uniform vec2 uJitter;
uniform float uScan;
uniform float uBand;
uniform float uBandPos;

float hash12(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
	vec2 px = 1.0 / uRes;
	float row = floor(uv.y * uRes.y);

	// VHS-полоса: строки внутри неё рвутся по горизонтали
	float bd = (uv.y - uBandPos) / 0.035;
	float band = exp(-bd * bd) * uBand;
	vec2 suv = uv + uJitter;
	suv.x += band * (hash12(vec2(row, uFrame)) - 0.5) * 0.035;

	// Хроматическая аберрация: растёт к краям (квадрат расстояния от центра)
	vec2 c = suv - 0.5;
	vec2 ca = c * dot(c, c) * uCA;
	vec3 col;
	col.r = texture2D(inputBuffer, suv + ca).r;
	col.g = texture2D(inputBuffer, suv).g;
	col.b = texture2D(inputBuffer, suv - ca).b;

	// Мягкость: размытие 3×3 (гаусс-подобные веса — без «крестиков» у точек)
	if (uSoft > 0.0) {
		vec3 o = texture2D(inputBuffer, suv + vec2(px.x, 0.0)).rgb
			+ texture2D(inputBuffer, suv - vec2(px.x, 0.0)).rgb
			+ texture2D(inputBuffer, suv + vec2(0.0, px.y)).rgb
			+ texture2D(inputBuffer, suv - vec2(0.0, px.y)).rgb;
		vec3 d = texture2D(inputBuffer, suv + px).rgb
			+ texture2D(inputBuffer, suv - px).rgb
			+ texture2D(inputBuffer, suv + vec2(px.x, -px.y)).rgb
			+ texture2D(inputBuffer, suv + vec2(-px.x, px.y)).rgb;
		vec3 blur = (col * 4.0 + o * 2.0 + d) / 16.0;
		col = mix(col, blur, uSoft);
	}

	// Дальше всё в sRGB: пороги, зерно и виньетка — «как видит глаз».
	// (postprocessing работает в линейном цвете и кодирует в sRGB на выходе)
	col = pow(max(col, 0.0), vec3(1.0 / 2.2));

	// Почти монохром + холодный зелёно-серый в тенях
	float l = dot(col, vec3(0.299, 0.587, 0.114));
	// Избирательный цвет: насыщенный красный («рана», стоп-огни) обходит десатурацию
	// Чистота тёплого цвета: окна (≤0.45) уходят в монохром, натрий фонарей (≈0.55)
	// сохраняет часть оранжевого, «рана» и стоп-огни (≈0.9) — красный целиком
	float chroma = (col.r - max(col.g, col.b)) / max(col.r, 1e-3);
	float redness = smoothstep(0.48, 0.78, chroma) * smoothstep(0.03, 0.12, col.r);
	col = mix(col, vec3(l), uDesat * (1.0 - uKeepRed * redness));
	float shadows = 1.0 - smoothstep(0.0, 0.45, l);
	col = mix(col, col * uShadowTint * 1.6, shadows * uTintAmount);

	// Раздавить чёрные и поднять контраст — фон уходит в глубокий чёрный
	col = max(col - uBlack, 0.0) / (1.0 - uBlack);
	col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);

	// Мерцание яркости
	col *= 1.0 - uFlicker;

	// Шум внутри VHS-полосы
	col += band * (hash12(vec2(uv.x * uRes.x, row + uFrame)) - 0.3) * 0.25;

	// Сканлайны (по строкам низкого разрешения)
	col *= 1.0 - uScan * (0.5 + 0.5 * cos(uv.y * uRes.y * 3.14159265));

	// Тяжёлая виньетка: края почти чёрные
	vec2 v = (uv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
	float vig = smoothstep(uVignetteSize, uVignetteSize - 0.55, length(v));
	col *= mix(1.0, vig, uVignette);

	// Зерно: новое каждый кадр, заметно и на светлом
	float n = hash12(uv * uRes + vec2(uFrame * 37.0, uFrame * 91.0)) - 0.5;
	col += n * uGrain;
	col *= 1.0 + n * uGrain * uGrainLight;

	col = mix(col, vec3(1.0), uFlash);
	outputColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), inputColor.a);
}`;

export type FearParams = {
	grain: number;
	grainLight: number;
	desaturation: number;
	keepRed: number;
	shadowTint: string;
	tintAmount: number;
	blackCrush: number;
	contrast: number;
	vignette: number;
	vignetteSize: number;
	aberration: number;
	soft: number;
	flicker: number;
	flickerRate: number;
	jitter: number;
	scanlines: number;
	vhsStrength: number;
	vhsRate: number;
	grainFps: number;
};

export class FearEffect extends Effect {
	params: FearParams;
	/** Дополнительная аберрация извне (например, на гиперпрыжке) */
	extraAberration = 0;
	/** Множители «прояснения» кадра к финалу (1 — как в настройках) */
	grainMul = 1;
	vignetteMul = 1;
	/** 0→1: кадр стягивается в точку (вход в гиперпрыжок) */
	pull = 0;
	/** Белая вспышка 0..1 */
	flash = 0;
	/** 1 — чистый кадр: без зерна, дрожания, аберрации, сканлайнов и VHS */
	clean = 0;

	private time = 0;
	private frameClock = 0;
	private flickerLeft = 0;
	private bandPos = -1;
	private bandSpeed = 0;
	private jitterLeft = 0;
	private jitterClock = 0;

	constructor(params: FearParams) {
		super("FearEffect", fragment, {
			blendFunction: BlendFunction.NORMAL,
			attributes: EffectAttribute.CONVOLUTION,
			uniforms: new Map<string, THREE.Uniform>([
				["uRes", new THREE.Uniform(new THREE.Vector2(1, 1))],
				["uFrame", new THREE.Uniform(0)],
				["uGrain", new THREE.Uniform(0)],
				["uGrainLight", new THREE.Uniform(0)],
				["uDesat", new THREE.Uniform(0)],
				["uKeepRed", new THREE.Uniform(0)],
				["uShadowTint", new THREE.Uniform(new THREE.Color())],
				["uTintAmount", new THREE.Uniform(0)],
				["uBlack", new THREE.Uniform(0)],
				["uContrast", new THREE.Uniform(1)],
				["uVignette", new THREE.Uniform(0)],
				["uVignetteSize", new THREE.Uniform(0.9)],
				["uCA", new THREE.Uniform(0)],
				["uSoft", new THREE.Uniform(0)],
				["uFlicker", new THREE.Uniform(0)],
				["uJitter", new THREE.Uniform(new THREE.Vector2())],
				["uScan", new THREE.Uniform(0)],
				["uBand", new THREE.Uniform(0)],
				["uBandPos", new THREE.Uniform(-1)],
				["uFlash", new THREE.Uniform(0)],
			]),
		});
		this.params = params;
	}

	private u<T>(name: string) {
		return this.uniforms.get(name) as THREE.Uniform<T>;
	}

	override setSize(width: number, height: number) {
		this.u<THREE.Vector2>("uRes").value.set(width, height);
	}

	override update(
		_renderer: THREE.WebGLRenderer,
		_input: THREE.WebGLRenderTarget,
		dt = 1 / 60,
	) {
		const p = this.params;
		this.time += dt;

		// Зерно обновляется с «частотой плёнки», а не монитора
		this.frameClock += dt;
		if (this.frameClock >= 1 / p.grainFps) {
			this.frameClock = 0;
			this.u<number>("uFrame").value =
				(this.u<number>("uFrame").value + 1) % 1000;
		}

		// Редкое мерцание: короткие провалы яркости
		if (this.flickerLeft <= 0 && Math.random() < dt * p.flickerRate) {
			this.flickerLeft = 0.06 + Math.random() * 0.22;
		}
		let flick = p.flicker * 0.06 * Math.random(); // постоянная «дрожь» лампы
		if (this.flickerLeft > 0) {
			this.flickerLeft -= dt;
			flick += p.flicker * (0.35 + Math.random() * 0.65);
		}
		this.u<number>("uFlicker").value = Math.min(0.95, flick) * (1 - this.clean);

		// Дрожание кадра: сдвиг на ЦЕЛЫЕ пиксели и не чаще 12 раз/с.
		// Субпиксельный сдвиг каждый кадр заставлял мелкие окна мерцать.
		const res = this.u<THREE.Vector2>("uRes").value;
		const j = this.u<THREE.Vector2>("uJitter").value;
		if (this.jitterLeft <= 0 && Math.random() < dt * 0.4)
			this.jitterLeft = 0.12;
		const hop = this.jitterLeft > 0 ? 3 : 1;
		this.jitterLeft -= dt;
		this.jitterClock += dt;
		if (this.jitterClock >= 1 / 12) {
			this.jitterClock = 0;
			j.set(
				(Math.round((Math.random() - 0.5) * p.jitter * hop) / res.x) *
					(1 - this.clean),
				(Math.round((Math.random() - 0.5) * p.jitter * hop) / res.y) *
					(1 - this.clean),
			);
		}

		// VHS-полоса иногда проходит снизу вверх
		if (this.bandPos < 0 && Math.random() < dt * p.vhsRate) {
			this.bandPos = -0.05;
			this.bandSpeed = 0.35 + Math.random() * 0.5;
		}
		if (this.bandPos >= -0.05) {
			this.bandPos += dt * this.bandSpeed;
			if (this.bandPos > 1.1) this.bandPos = -1;
		}
		this.u<number>("uBandPos").value = this.bandPos;
		this.u<number>("uBand").value =
			this.bandPos >= -0.05 ? p.vhsStrength * (1 - this.clean) : 0;

		const dirty = 1 - this.clean;
		this.u<number>("uGrain").value = p.grain * this.grainMul * dirty;
		this.u<number>("uGrainLight").value = p.grainLight;
		this.u<number>("uDesat").value = p.desaturation;
		this.u<number>("uKeepRed").value = p.keepRed;
		this.u<THREE.Color>("uShadowTint").value.set(p.shadowTint);
		this.u<number>("uTintAmount").value = p.tintAmount;
		this.u<number>("uBlack").value = p.blackCrush;
		this.u<number>("uContrast").value = p.contrast;
		// Перед входом виньетка смыкается почти в точку
		this.u<number>("uVignette").value = Math.max(
			p.vignette * this.vignetteMul * dirty,
			this.pull,
		);
		this.u<number>("uVignetteSize").value =
			p.vignetteSize * (1 - 0.82 * this.pull);
		this.u<number>("uCA").value = (p.aberration + this.extraAberration) * dirty;
		this.u<number>("uSoft").value = p.soft * dirty;
		this.u<number>("uScan").value = p.scanlines * dirty;
		this.u<number>("uFlash").value = this.flash;
	}
}
