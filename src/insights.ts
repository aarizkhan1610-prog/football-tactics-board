import type { DetectedEvent, InsightMarker, MatchAnalysis } from "./types";

// How many insights to surface is a question about the coach's attention, not
// about the footage, so it is budgeted against viewing time: roughly one prompt
// per this many seconds of play. Fixed thresholds cannot do that — the same
// numbers that keep a 90-minute match readable leave a 30-second clip silent.
const TARGET_SECONDS_PER_INSIGHT = 45;
// Floor on the budget, so a short clip still has something to say.
const MIN_INSIGHTS = 3;
// Two markers closer together than this read as one moment, whatever the
// budget allows. Scales up with the clip so a long match does not cluster.
const MIN_GAP_S = 4;
// A local peak smaller than this is detector noise, not a busier phase.
const MIN_SURGE_DELTA = 2;
// Activity peaks all say the same sentence, so they may fill only this share of
// the budget: a strip that repeats itself is one a coach stops reading. The
// rest goes to detected events, which each describe something different.
const MAX_SURGE_SHARE = 1 / 3;

/**
 * Peaks in the players-on-screen series, strongest first. The baseline is an
 * EMA of what has been on screen so far, so this measures "busier than this
 * match has been", not an absolute count.
 */
function surgeCandidates(activity: [number, number][]): InsightMarker[] {
  const candidates: InsightMarker[] = [];
  let baseline = 0;
  for (let i = 0; i < activity.length; i++) {
    const [t, count] = activity[i];
    const prev = activity[i - 1]?.[1] ?? count;
    const next = activity[i + 1]?.[1] ?? count;
    const delta = count - baseline;
    if (baseline > 0 && count >= prev && count >= next && delta >= MIN_SURGE_DELTA) {
      candidates.push({
        id: `surge-${i}`,
        videoTime: t,
        label: `Busy phase — ${count} players in view`,
        severity: Math.round(delta),
        kind: "surge",
      });
    }
    baseline = baseline === 0 ? count : baseline * 0.8 + count * 0.2;
  }
  return candidates.sort((a, b) => b.severity - a.severity);
}

/**
 * Thin a time-ordered list down to `budget` by spacing rather than by cutting
 * the tail — a full match produces more events than the budget, and truncating
 * would leave its closing stretch with nothing flagged.
 */
function paceToBudget(markers: InsightMarker[], budget: number): InsightMarker[] {
  if (markers.length <= budget) return markers;
  const last = markers.length - 1;
  return Array.from({ length: budget }, (_, i) => markers[Math.round((i * last) / (budget - 1))]);
}

/**
 * Derive replayable insight markers from a completed analysis. Pure and
 * deterministic so it can be unit-tested without the app.
 *
 * Detected tactical events are offered first — each names something specific
 * that happened — and activity peaks fill what is left of the budget.
 */
export function deriveInsightMarkers(
  analysis: MatchAnalysis,
  events: DetectedEvent[]
): InsightMarker[] {
  const activity = analysis.activity;
  const span = activity.length > 1 ? activity[activity.length - 1][0] - activity[0][0] : 0;
  const budget = Math.max(MIN_INSIGHTS, Math.round(span / TARGET_SECONDS_PER_INSIGHT));
  const minGap = Math.max(MIN_GAP_S, span / (2 * budget));
  const surgeAllowance = Math.max(1, Math.round(budget * MAX_SURGE_SHARE));

  const eventMarkers: InsightMarker[] = events.map((ev) => ({
    id: `event-${ev.id}`,
    videoTime: ev.videoTime,
    label: ev.team ? `${ev.type} · Team ${ev.team}` : ev.type,
    severity: 5,
    kind: "event",
  }));

  const chosen: InsightMarker[] = [];
  let surgesTaken = 0;
  for (const marker of [...paceToBudget(eventMarkers, budget), ...surgeCandidates(activity)]) {
    if (chosen.length >= budget) break;
    if (marker.kind === "surge" && surgesTaken >= surgeAllowance) continue;
    if (chosen.some((c) => Math.abs(c.videoTime - marker.videoTime) < minGap)) continue;
    chosen.push(marker);
    if (marker.kind === "surge") surgesTaken += 1;
  }

  return chosen.sort((a, b) => a.videoTime - b.videoTime);
}
