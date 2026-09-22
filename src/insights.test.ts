import { describe, expect, it } from "vitest";
import { deriveInsightMarkers } from "./insights";
import type { DetectedEvent, MatchAnalysis } from "./types";

function analysis(activity: [number, number][]): MatchAnalysis {
  return {
    framesAnalyzed: activity.length,
    avgPlayers: 0,
    detectionCounts: {},
    heatmap: [],
    activity,
    modelsReady: true,
    teamA: null,
    teamB: null,
    pitchHeatmap: null,
    calibratedFrac: 1,
  };
}

const steady = (from: number, to: number, count: number): [number, number][] =>
  Array.from({ length: to - from }, (_, i) => [from + i, count]);

describe("deriveInsightMarkers", () => {
  it("flags a spike above the rolling baseline", () => {
    const markers = deriveInsightMarkers(
      analysis([...steady(0, 4, 10), [4, 20], ...steady(5, 7, 10)]),
      []
    );

    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({ videoTime: 4, kind: "surge", severity: 10 });
  });

  it("ignores a count that only matches the baseline", () => {
    expect(deriveInsightMarkers(analysis(steady(0, 10, 10)), [])).toEqual([]);
  });

  it("keeps a minimum gap between surges so one busy spell is one marker", () => {
    const markers = deriveInsightMarkers(
      analysis([...steady(0, 4, 10), [4, 20], ...steady(5, 8, 10), [8, 22], [9, 10]]),
      []
    );

    expect(markers.map((m) => m.videoTime)).toEqual([4]);
  });

  it("carries backend events through, labelled with their team", () => {
    const events: DetectedEvent[] = [
      { id: "det-0", videoTime: 12, type: "Transition (left->right)", team: "B" },
      { id: "det-1", videoTime: 3, type: "Final-third play (right)", team: null },
    ];
    const markers = deriveInsightMarkers(analysis([]), events);

    expect(markers.map((m) => [m.videoTime, m.label])).toEqual([
      [3, "Final-third play (right)"],
      [12, "Transition (left->right) · Team B"],
    ]);
    expect(markers.every((m) => m.kind === "event")).toBe(true);
  });

  it("returns markers in video order", () => {
    const events: DetectedEvent[] = [{ id: "det-0", videoTime: 6, type: "Shot", team: "A" }];
    const markers = deriveInsightMarkers(
      analysis([...steady(0, 4, 10), [4, 20], ...steady(5, 8, 10)]),
      events
    );

    expect(markers.map((m) => m.videoTime)).toEqual([4, 6]);
  });
});
