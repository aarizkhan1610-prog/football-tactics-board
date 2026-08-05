import { useBoardStore } from "../store";
import type { TrackFrame } from "../types";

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

/**
 * Animated top-down radar. Reads the per-frame tracks file and draws each
 * tracked player as a team-coloured dot in real pitch coordinates, snapping to
 * the frame nearest the playhead so it animates as the video plays.
 */
export function Radar() {
  const tracks = useBoardStore((s) => s.tracks);
  const videoTime = useBoardStore((s) => s.videoTime);
  const teamA = useBoardStore((s) => s.matchAnalysis?.teamA ?? null);
  const teamB = useBoardStore((s) => s.matchAnalysis?.teamB ?? null);

  if (!tracks || tracks.frames.length === 0) return null;

  const dots = interpolatedDots(tracks.frames, videoTime);
  const colorA = teamA?.color ?? "#3b82f6";
  const colorB = teamB?.color ?? "#ef4444";
  const line = "rgba(210,232,220,0.45)";

  return (
    <>
      <p className="footage-sub">Live radar (top-down)</p>
      <div className="radar">
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Top-down player radar">
          <rect x="0" y="0" width={W} height={H} fill="#16311f" />
          <g fill="none" stroke={line} strokeWidth="0.4">
            <rect x="1" y="1" width={W - 2} height={H - 2} />
            <line x1={W / 2} y1="1" x2={W / 2} y2={H - 1} />
            <circle cx={W / 2} cy={H / 2} r="9.15" />
            {/* left boxes + spot */}
            <rect x="1" y="14.5" width="20.15" height="41" />
            <rect x="1" y="25.84" width="5.5" height="18.32" />
            <circle cx="11" cy={H / 2} r="0.5" fill={line} stroke="none" />
            {/* right boxes + spot */}
            <rect x={W - 1 - 20.15} y="14.5" width="20.15" height="41" />
            <rect x={W - 1 - 5.5} y="25.84" width="5.5" height="18.32" />
            <circle cx={W - 11} cy={H / 2} r="0.5" fill={line} stroke="none" />
            <circle cx={W / 2} cy={H / 2} r="0.5" fill={line} stroke="none" />
          </g>
          {dots.map((p) => (
            <circle
              key={p.id}
              cx={p.x * W}
              cy={p.y * H}
              r="1.7"
              fill={p.team === "A" ? colorA : colorB}
              fillOpacity={p.opacity}
              stroke="#0b120f"
              strokeWidth="0.4"
            />
          ))}
        </svg>
      </div>
      <p className="cv-caveat">
        Tracked players in real pitch coordinates, synced to playback ({tracks.frames.length} frames · {tracks.fps} fps).
      </p>
    </>
  );
}
