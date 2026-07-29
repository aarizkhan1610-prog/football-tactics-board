import type { Detection } from "./detector";

export interface Track {
  id: number;
  bbox: [number, number, number, number];
  missed: number;
}

function iou(a: [number, number, number, number], b: [number, number, number, number]): number {
  const [ax, ay, aw, ah] = a;
  const [bx, by, bw, bh] = b;
  const x1 = Math.max(ax, bx);
  const y1 = Math.max(ay, by);
  const x2 = Math.min(ax + aw, bx + bw);
  const y2 = Math.min(ay + ah, by + bh);
  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const inter = interW * interH;
  const union = aw * ah + bw * bh - inter;
  return union > 0 ? inter / union : 0;
}

const MAX_MISSED_TICKS = 4;
const MIN_IOU_MATCH = 0.25;

/**
 * Frame-to-frame tracking by IoU overlap — gives each detected person a stable
 * id while they stay visible and roughly in place between ticks. This is NOT
 * appearance-based re-identification: an id will be lost and reassigned after
 * an occlusion, a camera cut, or leaving and re-entering frame.
 */
export class PersonTracker {
  private tracks: Track[] = [];
  private nextId = 1;

  update(detections: Detection[]): Track[] {
    const boxes = detections.filter((d) => d.class === "person").map((d) => d.bbox);
    const matchedTrackIdx = new Set<number>();
    const matchedBoxIdx = new Set<number>();

    const pairs: { ti: number; bi: number; score: number }[] = [];
    this.tracks.forEach((track, ti) => {
      boxes.forEach((box, bi) => {
        const score = iou(track.bbox, box);
        if (score >= MIN_IOU_MATCH) pairs.push({ ti, bi, score });
      });
    });
    pairs.sort((a, b) => b.score - a.score);

    for (const { ti, bi } of pairs) {
      if (matchedTrackIdx.has(ti) || matchedBoxIdx.has(bi)) continue;
      this.tracks[ti] = { ...this.tracks[ti], bbox: boxes[bi], missed: 0 };
      matchedTrackIdx.add(ti);
      matchedBoxIdx.add(bi);
    }

    const survivors: Track[] = [];
    this.tracks.forEach((track, ti) => {
      if (matchedTrackIdx.has(ti)) {
        survivors.push(track);
        return;
      }
      const aged = { ...track, missed: track.missed + 1 };
      if (aged.missed <= MAX_MISSED_TICKS) survivors.push(aged);
    });

    boxes.forEach((box, bi) => {
      if (matchedBoxIdx.has(bi)) return;
      survivors.push({ id: this.nextId++, bbox: box, missed: 0 });
    });

    this.tracks = survivors;
    return this.tracks;
  }

  reset() {
    this.tracks = [];
    this.nextId = 1;
  }
}
