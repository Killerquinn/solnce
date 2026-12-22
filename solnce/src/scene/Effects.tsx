import { useFrame } from "@react-three/fiber";
import {
	Bloom,
	ChromaticAberration,
	EffectComposer,
	ToneMapping,
	Vignette,
} from "@react-three/postprocessing";
import { type BloomEffect, ToneMappingMode } from "postprocessing";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { audio } from "../audio";
import { shared } from "../shared";

export function Effects() {
	const bloom = useRef<BloomEffect>(null);
	const caOffset = useMemo(() => new THREE.Vector2(0.0004, 0.0004), []);

	useFrame(() => {
		if (bloom.current) {
			bloom.current.intensity = 0.5 + audio.level * 0.5 + shared.warp * 0.35;
		}
		const ca = 0.0004 + shared.warp * 0.0035 + audio.bass * 0.0012;
		caOffset.set(ca, ca * 0.6);
	});

	return (
		<EffectComposer multisampling={0}>
			<Bloom
				ref={bloom}
				mipmapBlur
				luminanceThreshold={0.72}
				luminanceSmoothing={0.15}
				intensity={0.5}
				radius={0.7}
			/>
			<ChromaticAberration
				offset={caOffset}
				radialModulation
				modulationOffset={0.25}
			/>
			<ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
			<Vignette offset={0.28} darkness={0.82} />
		</EffectComposer>
	);
}
