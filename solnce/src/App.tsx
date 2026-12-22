import { Canvas } from "@react-three/fiber";
import { Leva } from "leva";
import { Perf } from "r3f-perf";
import { Suspense, useEffect, useState } from "react";
import { Overlay } from "./Overlay";
import { Cars } from "./scene/Cars";
import { City } from "./scene/City";
import { Clouds } from "./scene/Clouds";
import { Effects } from "./scene/Effects";
import { Rig } from "./scene/Rig";
import { Sky } from "./scene/Sky";
import { FOG_COLOR, FOG_DENSITY } from "./shared";
import "./App.css";

export default function App() {
	// H — показать/спрятать панель настроек, P — счётчик FPS (r3f-perf)
	const [panel, setPanel] = useState(true);
	const [perf, setPerf] = useState(true);
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.repeat) return;
			if (e.code === "KeyH") setPanel((v) => !v);
			if (e.code === "KeyP") setPerf((v) => !v);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	return (
		<>
			<Leva hidden={!panel} collapsed titleBar={{ title: "камера · H" }} />
			<Canvas
				className="stage"
				flat
				dpr={0.5}
				gl={{ antialias: false, powerPreference: "high-performance" }}
				camera={{ fov: 50, near: 0.5, far: 3000, position: [0, 1.7, 48] }}
			>
				<color attach="background" args={[FOG_COLOR]} />
				<fogExp2 attach="fog" args={[FOG_COLOR, FOG_DENSITY]} />
				{import.meta.env.DEV && perf && (
					// Под верхней полосой кадра — иначе её закрывает letterbox
					<Perf
						position="top-left"
						minimal
						style={{ top: "calc(7vh + 10px)", left: "10px" }}
					/>
				)}
				<Suspense fallback={null}>
					<Rig />
					<Sky />
					<City />
					<Cars />
					<Clouds />
					<Effects />
				</Suspense>
			</Canvas>
			<Overlay />
			{/* Длина «плёнки»: высота страницы задаёт длительность скролла */}
			<div className="film" />
		</>
	);
}
