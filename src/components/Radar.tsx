import { useMemo, useState } from "react";
import { useBoardStore } from "../store";
import type { TrackFrame } from "../types";

const NO_FRAMES: TrackFrame[] = [];

// Pitch markings in a 120 x 70 space (metres-ish; matches the 12000x7000 cm
// SoccerPitchConfiguration the tracks are calibrated to).
const W = 120;
const H = 70;

interface Dot {
  id: number;
  team: "A" | "B";
  x: number;
  y: number;
  opacity: number;
}

/**
 * Player dots at time t, interpolated between the two bracketing track frames.
 * Matched track ids glide between positions; ids present in only one frame
 * cross-fade in/out, so motion is smooth despite the low frame rate and the
 * occasional id churn.
 */
function interpolatedDots(frames: TrackFrame[], t: number): Dot[] {
  if (frames.length === 0) return [];
  // Largest index i with frames[i].t <= t.
  let lo = 0;
  let hi = frames.length - 1;
  let i = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= t) {
      i = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const prev = frames[i];
  const next = frames[i + 1];
  if (t <= frames[0].t || !next) {
    const f = t <= frames[0].t ? frames[0] : prev;
    return f.players.map((p) => ({ ...p, opacity: 1 }));
  }
  const span = next.t - prev.t || 1;
  const frac = Math.min(1, Math.max(0, (t - prev.t) / span));
  const prevById = new Map(prev.players.map((p) => [p.id, p]));
  const nextById = new Map(next.players.map((p) => [p.id, p]));
  const dots: Dot[] = [];
  for (const id of new Set([...prevById.keys(), ...nextById.keys()])) {
    const a = prevById.get(id);
    const b = nextById.get(id);
    if (a && b) dots.push({ id, team: b.team, x: a.x + (b.x - a.x) * frac, y: a.y + (b.y - a.y) * frac, opacity: 1 });
    else if (a) dots.push({ id, team: a.team, x: a.x, y: a.y, opacity: 1 - frac });
    else if (b) dots.push({ id, team: b.team, x: b.x, y: b.y, opacity: frac });
  }
  return dots;
}

/** Ball position at time t, interpolated between bracketing frames, or null. */
function interpolatedBall(frames: TrackFrame[], t: number): { x: number; y: number } | null {
  if (frames.length === 0) return null;
  let lo = 0;
  let hi = frames.length - 1;
  let i = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= t) {
      i = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const prev = frames[i];
  const next = frames[i + 1];
  if (t <= frames[0].t || !next) return (t <= frames[0].t ? frames[0] : prev).ball ?? null;
  if (prev.ball && next.ball) {
    const frac = Math.min(1, Math.max(0, (t - prev.t) / (next.t - prev.t || 1)));
    return { x: prev.ball.x + (next.ball.x - prev.ball.x) * frac, y: prev.ball.y + (next.ball.y - prev.ball.y) * frac };
  }
  return prev.ball ?? next.ball ?? null;
}

interface AvgDot {
  id: number;
  team: "A" | "B";
  x: number;
  y: number;
  weight: number; // fraction of frames the track appears in (0..1)
}

/**
 * Each track's average pitch position over the match — a formation / average-
 * positions map. Filters out short-lived churn ids so the picture reflects the
 * players who were consistently on the pitch.
 */
function averagePositions(frames: TrackFrame[]): AvgDot[] {
  const acc = new Map<number, { sx: number; sy: number; n: number; a: number; b: number }>();
  for (const f of frames) {
    for (const p of f.players) {
      const e = acc.get(p.id) ?? { sx: 0, sy: 0, n: 0, a: 0, b: 0 };
      e.sx += p.x;
      e.sy += p.y;
      e.n += 1;
      if (p.team === "A") e.a += 1;
      else e.b += 1;
      acc.set(p.id, e);
    }
  }
  const minAppear = Math.max(3, Math.round(frames.length * 0.15));
  const out: AvgDot[] = [];
  for (const [id, e] of acc) {
    if (e.n < minAppear) continue;
    out.push({ id, team: e.a >= e.b ? "A" : "B", x: e.sx / e.n, y: e.sy / e.n, weight: e.n / frames.length });
  }
  return out;
}

/** Mean pitch-x of one team's average positions (their overall line height). */
function teamMeanX(dots: AvgDot[], team: "A" | "B"): number | null {
  const xs = dots.filter((d) => d.team === team).map((d) => d.x);
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
}

/**
 * Top-down radar over the per-frame tracks file. Two modes: Live animates each
 * tracked player synced to the playhead; Average shows season-style mean
 * positions (a formation map) with each team's average line.
 */
export function Radar() {
  const [mode, setMode] = useState<"live" | "avg">("live");
  const tracks = useBoardStore((s) => s.tracks);
  const videoTime = useBoardStore((s) => s.videoTime);
  const teamA = useBoardStore((s) => s.matchAnalysis?.teamA ?? null);
  const teamB = useBoardStore((s) => s.matchAnalysis?.teamB ?? null);

  // Averaging walks every frame, and live playback re-renders several times a
  // second — so it is computed once per tracks file rather than per tick.
  const frames = tracks?.frames ?? NO_FRAMES;
  const avg = useMemo(() => (mode === "avg" ? averagePositions(frames) : []), [frames, mode]);

  if (!tracks || frames.length === 0) return null;

  const colorA = teamA?.color ?? "#3b82f6";
  const colorB = teamB?.color ?? "#ef4444";
  const line = "rgba(210,232,220,0.45)";

  const live = interpolatedDots(frames, videoTime);
  const ball = mode === "live" ? interpolatedBall(frames, videoTime) : null;
  const avgLineA = mode === "avg" ? teamMeanX(avg, "A") : null;
  const avgLineB = mode === "avg" ? teamMeanX(avg, "B") : null;

  return (
    <>
      <div className="radar-head">
        <p className="footage-sub" style={{ margin: 0 }}>Radar (top-down)</p>
        <div className="radar-toggle">
          <button className={mode === "live" ? "on" : ""} onClick={() => setMode("live")}>Live</button>
          <button className={mode === "avg" ? "on" : ""} onClick={() => setMode("avg")}>Average</button>
        </div>
      </div>
      <div className="radar">
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Top-down player radar">
          <rect x="0" y="0" width={W} height={H} fill="#16311f" />
          <g fill="none" stroke={line} strokeWidth="0.4">
            <rect x="1" y="1" width={W - 2} height={H - 2} />
            <line x1={W / 2} y1="1" x2={W / 2} y2={H - 1} />
            <circle cx={W / 2} cy={H / 2} r="9.15" />
            <rect x="1" y="14.5" width="20.15" height="41" />
            <rect x="1" y="25.84" width="5.5" height="18.32" />
            <circle cx="11" cy={H / 2} r="0.5" fill={line} stroke="none" />
            <rect x={W - 1 - 20.15} y="14.5" width="20.15" height="41" />
            <rect x={W - 1 - 5.5} y="25.84" width="5.5" height="18.32" />
            <circle cx={W - 11} cy={H / 2} r="0.5" fill={line} stroke="none" />
            <circle cx={W / 2} cy={H / 2} r="0.5" fill={line} stroke="none" />
          </g>

          {mode === "live" &&
            live.map((p) => (
              <circle key={p.id} cx={p.x * W} cy={p.y * H} r="1.7"
                fill={p.team === "A" ? colorA : colorB} fillOpacity={p.opacity}
                stroke="#0b120f" strokeWidth="0.4" />
            ))}
          {mode === "live" && ball && (
            <g>
              {/* Yellow ring keeps the ball findable even against a white kit. */}
              <circle cx={ball.x * W} cy={ball.y * H} r="2.4" fill="none" stroke="#facc15" strokeWidth="0.5" opacity="0.9" />
              <circle cx={ball.x * W} cy={ball.y * H} r="1.05" fill="#ffffff" stroke="#0b120f" strokeWidth="0.5" />
            </g>
          )}

          {mode === "avg" && (
            <>
              {avgLineA !== null && (
                <line x1={avgLineA * W} y1="1" x2={avgLineA * W} y2={H - 1} stroke={colorA} strokeWidth="0.5" strokeDasharray="2 2" opacity="0.7" />
              )}
              {avgLineB !== null && (
                <line x1={avgLineB * W} y1="1" x2={avgLineB * W} y2={H - 1} stroke={colorB} strokeWidth="0.5" strokeDasharray="2 2" opacity="0.7" />
              )}
              {avg.map((p) => (
                <circle key={p.id} cx={p.x * W} cy={p.y * H} r={1.4 + p.weight * 1.8}
                  fill={p.team === "A" ? colorA : colorB} fillOpacity={0.5 + p.weight * 0.5}
                  stroke="#0b120f" strokeWidth="0.4" />
              ))}
            </>
          )}
        </svg>
      </div>
      <p className="cv-caveat">
        {mode === "live"
          ? `Tracked players in real pitch coordinates, synced to playback (${tracks.frames.length} frames · ${tracks.fps} fps).`
          : `Average position of each consistently-tracked player; dashed lines mark each team's mean line. Dot size scales with time on screen.`}
      </p>
    </>
  );
}
