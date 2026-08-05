import { useBoardStore } from "../store";
import type { TrackFrame } from "../types";

// Pitch markings in a 120 x 70 space (metres-ish; matches the 12000x7000 cm
// SoccerPitchConfiguration the tracks are calibrated to).
const W = 120;
const H = 70;

/** Nearest frame to time t via binary search (frames are time-ordered). */
function nearestFrame(frames: TrackFrame[], t: number): TrackFrame | null {
  if (frames.length === 0) return null;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(frames[lo - 1].t - t) <= Math.abs(frames[lo].t - t)) return frames[lo - 1];
  return frames[lo];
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

  const frame = nearestFrame(tracks.frames, videoTime);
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
          {frame?.players.map((p) => (
            <circle
              key={p.id}
              cx={p.x * W}
              cy={p.y * H}
              r="1.7"
              fill={p.team === "A" ? colorA : colorB}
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
