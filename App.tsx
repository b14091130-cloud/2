import { useEffect, useRef, useState, type PointerEvent as PE } from "react";
import { Game, type Mode } from "./game/game";

export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game | null>(null);
  const [mode, setMode] = useState<Mode>("photo");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [stats, setStats] = useState({ fps: 0, tier: 0, auto: true });
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  useEffect(() => {
    let g: Game;
    try {
      g = new Game(canvas.current!, setMode);
    } catch {
      setError(true);
      return;
    }
    game.current = g;
    g.onStats = (fps, tier, auto) => setStats({ fps, tier, auto });
    if (new URLSearchParams(location.search).has("debug")) (window as unknown as { game: Game }).game = g;
    g.init().then(() => setReady(true)).catch((e) => { console.error(e); setError(true); });
    return () => g.dispose();
  }, []);

  const stick = (e: PE<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    let x = (e.clientX - r.left - r.width / 2) / 44, y = (e.clientY - r.top - r.height / 2) / 44;
    const l = Math.max(1, Math.hypot(x, y));
    x /= l; y /= l;
    setKnob({ x, y });
    game.current!.stick = { x, y: -y };
  };
  const release = () => { setKnob({ x: 0, y: 0 }); if (game.current) game.current.stick = { x: 0, y: 0 }; };
  const touch = game.current?.touch;

  return (
    <main className="fixed inset-0 select-none overflow-hidden bg-[#050605] text-[#e8e4d8]">
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-label="Покинута зала" />

      {stats.fps > 0 && (
        <button onClick={() => game.current?.nextQuality()} className="absolute left-4 top-4 z-10 rounded bg-black/55 px-3 py-2 text-sm tabular-nums">
          {stats.fps} FPS, графіка {stats.tier + 1}/5{stats.auto ? " авто" : ""}
        </button>
      )}

      {mode === "photo" && (
        <div className="absolute inset-x-0 bottom-0 flex bg-gradient-to-t from-black/80 to-transparent pt-16 flex-wrap items-center justify-between gap-4 p-5 sm:p-8">
          {error ? (
            <p className="text-sm">Не вдалося запустити 3D. Увімкніть апаратне прискорення у браузері й оновіть сторінку.</p>
          ) : (
            <>
              <button disabled={!ready} onClick={() => game.current?.enter()} className="rounded bg-[#e8e4d8] px-6 py-3 text-base font-semibold text-[#14170f] hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white disabled:opacity-60">
                {ready ? "Зайти всередину" : "Завантаження…"}
              </button>
              <p className="text-sm text-[#d6d3c8]">
                {touch ? "Джойстик: рух. Свайп: огляд." : "WASD: рух, Shift: біг, Пробіл: стрибок, F: місце з фото, G: графіка, M: звук. Вихід у ліс через дальні двері."}
              </p>
            </>
          )}
        </div>
      )}

      {mode === "walk" && touch && (
        <>
          <div
            className="absolute inset-0 touch-none"
            onPointerDown={(e) => { drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }; }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || d.id !== e.pointerId) return;
              game.current!.look((e.clientX - d.x) * 0.005, (e.clientY - d.y) * 0.005);
              d.x = e.clientX; d.y = e.clientY;
            }}
            onPointerUp={() => { drag.current = null; }}
            onPointerCancel={() => { drag.current = null; }}
          />
          <div
            className="absolute bottom-8 left-6 flex h-32 w-32 touch-none items-center justify-center rounded-full border border-white/40 bg-black/30"
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); stick(e); }}
            onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) stick(e); }}
            onPointerUp={release}
            onPointerCancel={release}
          >
            <span className="h-12 w-12 rounded-full bg-white/50" style={{ transform: `translate(${knob.x * 40}px, ${knob.y * 40}px)` }} />
          </div>
          <button onPointerDown={() => game.current?.jump()} className="absolute bottom-14 right-8 h-20 w-20 touch-none rounded-full border border-white/40 bg-black/30 text-sm">Стрибок</button>
          <button onClick={() => game.current?.leave()} className="absolute right-4 top-4 rounded bg-black/60 px-4 py-3 text-sm">Вийти</button>
        </>
      )}
    </main>
  );
}
