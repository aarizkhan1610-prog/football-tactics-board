import * as tf from "@tensorflow/tfjs";
import * as cocoSsd from "@tensorflow-models/coco-ssd";

let modelPromise: Promise<cocoSsd.ObjectDetection> | null = null;

export function loadDetectionModel(): Promise<cocoSsd.ObjectDetection> {
  if (!modelPromise) {
    // "mobilenet_v2" trades some speed for meaningfully better detection
    // accuracy than the default "lite_mobilenet_v2" — worth it now that the
    // input frame is already downscaled before detection runs.
    modelPromise = tf.ready().then(() => cocoSsd.load({ base: "mobilenet_v2" }));
  }
  return modelPromise;
}

export interface Detection {
  class: "person";
  score: number;
  /** [x, y, width, height] in the source image's pixel space. */
  bbox: [number, number, number, number];
}

// COCO's "sports ball" class is trained almost entirely on close-up
// basketballs/tennis balls — it does not generalize to a small, fast,
// motion-blurred ball seen from a wide broadcast angle, so we don't use it.
const MIN_SCORE = 0.55;
const MAX_BOXES = 30;

export async function detectFrame(
  source: HTMLVideoElement | HTMLCanvasElement
): Promise<Detection[]> {
  const model = await loadDetectionModel();
  const predictions = await model.detect(source, MAX_BOXES, MIN_SCORE);
  return predictions
    .filter((p) => p.class === "person")
    .map((p) => ({
      class: "person" as const,
      score: p.score,
      bbox: p.bbox as [number, number, number, number],
    }));
}

/**
 * Rejects boxes that aren't shaped/sized like a person at broadcast
 * distance — cuts down on false positives from advertising boards, crowd
 * texture, and other COCO "person"-adjacent clutter.
 */
export function isPlausiblePersonBox(
  bbox: [number, number, number, number],
  frameWidth: number,
  frameHeight: number
): boolean {
  const [, , w, h] = bbox;
  if (w <= 0 || h <= 0) return false;
  const aspect = h / w;
  if (aspect < 1.1 || aspect > 5) return false;
  const heightFrac = h / frameHeight;
  if (heightFrac < 0.03 || heightFrac > 0.5) return false;
  return true;
}
