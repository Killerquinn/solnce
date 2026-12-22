import { AdaptiveDpr } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { Suspense } from "react";
import { Overlay } from "./Overlay";
import { City } from "./scene/City";
import { Effects } from "./scene/Effects";
import { Rig } from "./scene/Rig";
import { Sky } from "./scene/Sky";
import { FOG_COLOR, FOG_DENSITY } from "./shared";
import "./App.css";

export default function App() {
	return (
		<>
			<Canvas
				className="stage"
				flat
				dpr={[1, 1.75]}
				gl={{ antialias: false, powerPreference: "high-performance" }}
				camera={{ fov: 50, near: 0.1, far: 3000, position: [0, 1.7, 48] }}
			>
				<color attach="background" args={[FOG_COLOR]} />
				<fogExp2 attach="fog" args={[FOG_COLOR, FOG_DENSITY]} />
				<Suspense fallback={null}>
					<Rig />
					<Sky />
					<City />
					<Effects />
				</Suspense>
				<AdaptiveDpr pixelated={false} />
			</Canvas>
			<Overlay />
			{/* Длина «плёнки»: высота страницы задаёт длительность скролла */}
			<div className="film" />
		</>
	);
}
