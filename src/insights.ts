import type { DetectedEvent, InsightMarker, MatchAnalysis } from "./types";

// Surge detection over the offline activity series: a local peak in on-screen
// players that rises meaningfully above the rolling baseline marks a busy,
// likely-decisive phase (play entering a crowded area, a scramble, a set piece).
const SURGE_MIN_DELTA = 3; // players above the rolling baseline
const SURGE_MIN_GAP_S = 8; // min video-seconds between surge markers

/**
 * Derive replayable insight markers from a completed analysis. Pure and
 * deterministic so it can be unit-tested without the app. Two sources:
 *  - backend-detected tactical events (empty until event detection lands, but
 *    the plumbing is ready), and
 *  - surges in the activity series (populated today, from the fine-tuned YOLOv8
 *    detector — no in-browser inference).
 */
export function deriveInsightMarkers(
  analysis: MatchAnalysis,
  events: DetectedEvent[]
): InsightMarker[] {
  const markers: InsightMarker[] = [];

  for (const ev of events) {
    markers.push({
      id: `event-${ev.id}`,
      videoTime: ev.videoTime,
      label: ev.team ? `${ev.type} · Team ${ev.team}` : ev.type,
      severity: 5,
      kind: "event",
    });
  }

  const activity = analysis.activity;
  let baseline = 0;
  let lastMarkerT = -Infinity;
  for (let i = 0; i < activity.length; i++) {
    const [t, count] = activity[i];
    const prev = activity[i - 1]?.[1] ?? count;
    const next = activity[i + 1]?.[1] ?? count;
    const isLocalMax = count >= prev && count >= next;
    if (
      baseline > 0 &&
      isLocalMax &&
      count - baseline >= SURGE_MIN_DELTA &&
      t - lastMarkerT >= SURGE_MIN_GAP_S
    ) {
      markers.push({
        id: `surge-${i}`,
        videoTime: t,
        label: `Busy phase — ${count} players in view`,
        severity: Math.round(count - baseline),
        kind: "surge",
      });
      lastMarkerT = t;
    }
    baseline = baseline === 0 ? count : baseline * 0.8 + count * 0.2;
  }

  return markers.sort((a, b) => a.videoTime - b.videoTime);
}
