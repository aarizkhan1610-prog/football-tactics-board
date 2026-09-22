import { describe, expect, it } from "vitest";
import { derivePhysical } from "./metrics";
import type { TrackFrame, TracksDoc } from "./types";

// 120m x 70m, matching the pitch the tracks are calibrated to.
const doc = (frames: TrackFrame[]): TracksDoc => ({
  fps: 2,
  pitch: { length: 12000, width: 7000 },
  frames,
});

const at = (t: number, x: number, y = 0.5): TrackFrame => ({
  t,
  players: [{ id: 1, team: "A", x, y }],
});

describe("derivePhysical", () => {
  it("converts normalized pitch movement into metres and km/h", () => {
    // 0.05 of a 120m pitch = 6m, covered in one second.
    const physical = derivePhysical(doc([at(0, 0), at(1, 0.05)]));

    expect(physical.trackCount).toBe(1);
    expect(physical.perTrack[0].distanceM).toBeCloseTo(6, 6);
    expect(physical.perTrack[0].topSpeedKmh).toBeCloseTo(21.6, 6);
    expect(physical.perTrack[0].seconds).toBe(1);
  });

  it("drops teleport segments from id churn rather than inventing distance", () => {
    // Second segment implies ~108 m/s — an id switch, not a sprint.
    const physical = derivePhysical(doc([at(0, 0), at(1, 0.05), at(2, 0.95)]));

    expect(physical.perTrack[0].distanceM).toBeCloseTo(6, 6);
    expect(physical.perTrack[0].seconds).toBe(1);
    expect(physical.peakSpeedKmh).toBeCloseTo(21.6, 6);
  });

  it("ignores tracks seen in only one frame", () => {
    const physical = derivePhysical(
      doc([{ t: 0, players: [{ id: 7, team: "B", x: 0.5, y: 0.5 }] }])
    );

    expect(physical.trackCount).toBe(0);
    expect(physical.totalDistanceM).toBe(0);
  });

  it("measures across the pitch width as well as its length", () => {
    // 0.1 of a 70m pitch = 7m.
    const physical = derivePhysical(doc([at(0, 0.5, 0.4), at(1, 0.5, 0.5)]));

    expect(physical.perTrack[0].distanceM).toBeCloseTo(7, 6);
  });

  it("ranks tracks by distance covered", () => {
    const physical = derivePhysical(
      doc([
        { t: 0, players: [{ id: 1, team: "A", x: 0, y: 0.5 }, { id: 2, team: "B", x: 0, y: 0.5 }] },
        { t: 1, players: [{ id: 1, team: "A", x: 0.01, y: 0.5 }, { id: 2, team: "B", x: 0.05, y: 0.5 }] },
      ])
    );

    expect(physical.perTrack.map((t) => t.id)).toEqual([2, 1]);
  });
});
