import type { TracksDoc } from "./types";

// Segment speeds above this are treated as id switches or calibration jumps
// (a real player tops out well under this) and excluded from distance/top speed.
const MAX_SPEED_MS = 12; // ≈ 43 km/h

export interface TrackMetric {
  id: number;
  team: "A" | "B";
  distanceM: number;
  topSpeedKmh: number;
  seconds: number;
}

export interface PhysicalSummary {
  totalDistanceM: number;
  peakSpeedKmh: number;
  trackCount: number;
  perTrack: TrackMetric[];
}

/**
 * Per-track distance and speed from the calibrated tracks, in real units.
 * Deliberately conservative: teleport-like segments (from id churn or a homography
 * jump) are dropped, so figures under-count rather than fabricate. Fragmented by
 * id churn — these are indicative, not per-player season totals.
 */
export function derivePhysical(tracks: TracksDoc): PhysicalSummary {
  const lenM = tracks.pitch.length / 100; // cm → m (≈120)
  const widM = tracks.pitch.width / 100; // ≈70

  const byId = new Map<number, { team: "A" | "B"; pts: [number, number, number][] }>();
  for (const f of tracks.frames) {
    for (const p of f.players) {
      const e = byId.get(p.id) ?? { team: p.team, pts: [] };
      e.pts.push([f.t, p.x, p.y]);
      byId.set(p.id, e);
    }
  }

  const perTrack: TrackMetric[] = [];
  let peak = 0;
  for (const [id, e] of byId) {
    if (e.pts.length < 2) continue;
    let dist = 0;
    let top = 0;
    let secs = 0;
    for (let i = 1; i < e.pts.length; i++) {
      const [t0, x0, y0] = e.pts[i - 1];
      const [t1, x1, y1] = e.pts[i];
      const dt = t1 - t0;
      if (dt <= 0) continue;
      const dm = Math.hypot((x1 - x0) * lenM, (y1 - y0) * widM);
      const speed = dm / dt;
      if (speed > MAX_SPEED_MS) continue; // skip jump
      dist += dm;
      secs += dt;
      if (speed > top) top = speed;
    }
    const topKmh = top * 3.6;
    if (topKmh > peak) peak = topKmh;
    perTrack.push({ id, team: e.team, distanceM: dist, topSpeedKmh: topKmh, seconds: secs });
  }

  perTrack.sort((a, b) => b.distanceM - a.distanceM);
  return {
    totalDistanceM: perTrack.reduce((s, t) => s + t.distanceM, 0),
    peakSpeedKmh: peak,
    trackCount: perTrack.length,
    perTrack,
  };
}
