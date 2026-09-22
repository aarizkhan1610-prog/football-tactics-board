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

  it("keeps the strongest peak rather than the first one", () => {
    const markers = deriveInsightMarkers(
      analysis([...steady(0, 4, 10), [4, 20], ...steady(5, 8, 10), [8, 26], [9, 10]]),
      []
    );

    expect(markers.map((m) => m.videoTime)).toEqual([8]);
  });

  it("does not let repeated activity peaks fill the whole budget", () => {
    // Nine peaks, nothing else to say: the coach should not get nine copies of
    // the same sentence.
    const spiky: [number, number][] = [];
    for (let i = 0; i < 9; i++) spiky.push(...steady(i * 4, i * 4 + 3, 10), [i * 4 + 3, 20]);
    const markers = deriveInsightMarkers(analysis(spiky), []);

    expect(markers.length).toBeLessThanOrEqual(1 + spiky.length / 9);
    expect(markers.every((m) => m.kind === "surge")).toBe(true);
  });

  it("gives a short clip a floor of insights and a long one a matched rate", () => {
    const events = (n: number, spacing: number): DetectedEvent[] =>
      Array.from({ length: n }, (_, i) => ({
        id: `det-${i}`,
        videoTime: i * spacing,
        type: "Transition (left->right)",
        team: null,
      }));

    // 20s of play: the floor applies, so a handful still surface.
    expect(deriveInsightMarkers(analysis(steady(0, 20, 10)), events(8, 5))).toHaveLength(3);

    // 900s of play at ~one insight per 45s: about twenty, not all thirty.
    const long = deriveInsightMarkers(
      analysis([[0, 10], [900, 10]]),
      events(30, 30)
    );
    expect(long).toHaveLength(20);
    // Thinned across the whole match, not cut off at the twentieth event.
    expect(long[long.length - 1].videoTime).toBe(29 * 30);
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
    const events: DetectedEvent[] = [{ id: "det-0", videoTime: 12, type: "Shot", team: "A" }];
    const markers = deriveInsightMarkers(
      analysis([...steady(0, 4, 10), [4, 20], ...steady(5, 16, 10)]),
      events
    );

    expect(markers.map((m) => m.videoTime)).toEqual([4, 12]);
  });
});
