// Простое аудио-хранилище: <audio> + WebAudio-анализатор.
// Уровни громкости читаются из useFrame без ре-рендеров React.

type Listener = () => void;

const VOLUME_KEY = "zvezdy:volume";

function loadVolume() {
	const v = Number(localStorage.getItem(VOLUME_KEY));
	return Number.isFinite(v) && localStorage.getItem(VOLUME_KEY) !== null
		? Math.min(1, Math.max(0, v))
		: 0.7;
}

class AudioEngine {
	el: HTMLAudioElement;
	private ctx: AudioContext | null = null;
	private analyser: AnalyserNode | null = null;
	/** Отдельный «быстрый» анализатор только для ударов: основной сглажен, чтобы визуал не дёргался */
	private kickAnalyser: AnalyserNode | null = null;
	private kickData: Uint8Array<ArrayBuffer> | null = null;
	private master: GainNode | null = null;
	private testUntil = 0;
	private data: Uint8Array<ArrayBuffer> | null = null;
	private listeners = new Set<Listener>();

	/** Сглаженные уровни 0..1 */
	level = 0;
	bass = 0;
	high = 0;
	/** «Пинок» на сильных долях: 1 в момент удара бочки, быстро спадает к 0 */
	kick = 0;
	private kickSlow = 0;
	private kickSince = 1;

	/** Громкость 0..1 (положение ползунка) */
	volume = loadVolume();

	constructor() {
		this.el = new Audio();
		this.el.preload = "auto";
		this.el.crossOrigin = "anonymous";
		for (const ev of ["play", "pause", "ended", "loadedmetadata", "error"]) {
			this.el.addEventListener(ev, () => this.emit());
		}
	}

	subscribe = (fn: Listener) => {
		this.listeners.add(fn);
		return () => {
			this.listeners.delete(fn);
		};
	};

	private emit() {
		for (const fn of this.listeners) fn();
	}

	private ensureGraph() {
		if (this.ctx) return;
		this.ctx = new AudioContext();
		const src = this.ctx.createMediaElementSource(this.el);
		this.analyser = this.ctx.createAnalyser();
		this.analyser.fftSize = 512;
		this.analyser.smoothingTimeConstant = 0.8;
		this.data = new Uint8Array(this.analyser.frequencyBinCount);
		// Анализатор стоит до регулятора: визуал не зависит от громкости
		this.master = this.ctx.createGain();
		this.master.gain.value = this.gainFor(this.volume);
		src.connect(this.analyser);
		this.kickAnalyser = this.ctx.createAnalyser();
		this.kickAnalyser.fftSize = 256;
		this.kickAnalyser.smoothingTimeConstant = 0.2;
		this.kickData = new Uint8Array(this.kickAnalyser.frequencyBinCount);
		src.connect(this.kickAnalyser);
		this.analyser.connect(this.master);
		this.master.connect(this.ctx.destination);
	}

	/** Ползунок → усиление по квадратичной кривой: ближе к тому, как слышит ухо. */
	private gainFor(v: number) {
		return v * v;
	}

	setVolume(v: number) {
		this.volume = Math.min(1, Math.max(0, v));
		localStorage.setItem(VOLUME_KEY, String(this.volume));
		if (this.ctx && this.master) {
			this.master.gain.setTargetAtTime(
				this.gainFor(this.volume),
				this.ctx.currentTime,
				0.03,
			);
		}
		this.emit();
	}

	get testing() {
		return performance.now() < this.testUntil;
	}

	/**
	 * Тестовый звук для настройки громкости: холодный синт-аккорд ми-минор
	 * с эхом, ~3 секунды, по громкости как сам трек.
	 */
	async playTest() {
		this.ensureGraph();
		const ctx = this.ctx;
		const master = this.master;
		if (!ctx || !master) return;
		await ctx.resume();

		const bus = ctx.createGain();
		bus.gain.value = 0.9;
		const filter = ctx.createBiquadFilter();
		filter.type = "lowpass";
		filter.frequency.value = 2400;
		filter.Q.value = 0.7;
		const delay = ctx.createDelay(1);
		delay.delayTime.value = 0.32;
		const feedback = ctx.createGain();
		feedback.gain.value = 0.32;
		// Компрессор + подъём уровня: по замеру громкость теста совпадает
		// с треком (~−10 дБ RMS), пики не выше −0.5 дБ
		const comp = ctx.createDynamicsCompressor();
		comp.threshold.value = -20;
		comp.knee.value = 6;
		comp.ratio.value = 4;
		comp.attack.value = 0.003;
		comp.release.value = 0.25;
		const makeup = ctx.createGain();
		makeup.gain.value = 1.5;
		comp.connect(makeup);
		makeup.connect(master);
		bus.connect(filter);
		filter.connect(comp);
		filter.connect(delay);
		delay.connect(feedback);
		feedback.connect(delay);
		delay.connect(comp);

		const t0 = ctx.currentTime + 0.05;
		// Бас + арпеджио: E2, затем E4 G4 B4 E5
		const notes: [number, number, number][] = [
			[82.41, 0, 2.2],
			[329.63, 0, 1.6],
			[392.0, 0.18, 1.5],
			[493.88, 0.36, 1.4],
			[659.25, 0.54, 1.6],
		];
		for (const [freq, at, len] of notes) {
			const env = ctx.createGain();
			const start = t0 + at;
			env.gain.setValueAtTime(0, start);
			env.gain.linearRampToValueAtTime(freq < 100 ? 0.45 : 0.16, start + 0.02);
			env.gain.exponentialRampToValueAtTime(0.0001, start + len);
			env.connect(bus);
			for (const [type, detune] of [
				["sawtooth", -7],
				["triangle", 6],
			] as const) {
				const osc = ctx.createOscillator();
				osc.type = type;
				osc.frequency.value = freq;
				osc.detune.value = detune;
				osc.connect(env);
				osc.start(start);
				osc.stop(start + len + 0.05);
			}
		}
		// Глушим хвост эха и убираем узлы
		const end = t0 + 3.2;
		feedback.gain.setValueAtTime(0.32, end - 0.8);
		feedback.gain.linearRampToValueAtTime(0, end);
		const ms = (end - ctx.currentTime) * 1000;
		this.testUntil = performance.now() + ms;
		this.emit();
		setTimeout(() => {
			bus.disconnect();
			filter.disconnect();
			delay.disconnect();
			feedback.disconnect();
			comp.disconnect();
			makeup.disconnect();
			this.emit();
		}, ms + 200);
	}

	setSource(src: string) {
		this.el.src = src;
		this.el.load();
		this.emit();
	}

	async play() {
		this.ensureGraph();
		await this.ctx?.resume();
		await this.el.play();
	}

	pause() {
		this.el.pause();
	}

	get playing() {
		return !this.el.paused && !this.el.ended;
	}

	/** Вызывается каждый кадр. */
	update(dt: number) {
		if (!this.analyser || !this.data || !this.playing) {
			const k = Math.min(1, dt * 2);
			this.level += (0 - this.level) * k;
			this.bass += (0 - this.bass) * k;
			this.high += (0 - this.high) * k;
			this.kick *= Math.exp(-dt * 8);
			return;
		}
		this.analyser.getByteFrequencyData(this.data);
		const n = this.data.length;
		let all = 0;
		let lo = 0;
		let hi = 0;
		const loEnd = Math.floor(n * 0.06);
		const hiStart = Math.floor(n * 0.35);
		for (let i = 0; i < n; i++) {
			const v = this.data[i] / 255;
			all += v;
			if (i < loEnd) lo += v;
			if (i >= hiStart) hi += v;
		}
		const k = Math.min(1, dt * 12);
		this.level += (all / n - this.level) * k;
		this.bass += (lo / loEnd - this.bass) * k;
		this.high += ((hi / (n - hiStart)) * 2.2 - this.high) * k;

		// Удар бочки: всплеск самых низких полос (≈40–170 Гц) над их медленным средним
		let kickRaw = 0;
		if (this.kickAnalyser && this.kickData) {
			this.kickAnalyser.getByteFrequencyData(this.kickData);
			// fftSize 256 → полоса ~172 Гц: бины 0–1 ≈ бочка
			kickRaw = (this.kickData[0] + this.kickData[1]) / 510;
		}
		const flux = kickRaw - this.kickSlow;
		this.kickSlow += (kickRaw - this.kickSlow) * Math.min(1, dt * 4);
		this.kickSince += dt;
		this.kick *= Math.exp(-dt * 8);
		if (flux > 0.06 && this.kickSince > 0.18) {
			this.kick = Math.max(this.kick, Math.min(1, 0.4 + flux * 4));
			this.kickSince = 0;
		}
	}
}

export const audio = new AudioEngine();
