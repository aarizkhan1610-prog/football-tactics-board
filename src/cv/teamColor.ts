export type RGB = [number, number, number];

/**
 * Samples the average color of a bounding box's torso region (avoids the
 * grass background below and the head above) from a single pre-fetched
 * ImageData buffer for the whole frame. Reading pixels back from the GPU
 * (getImageData) is expensive — doing it once per frame and indexing into
 * the buffer per box is far cheaper than one getImageData call per player.
 */
export function sampleTorsoColorFromBuffer(
  imageData: ImageData,
  bbox: [number, number, number, number]
): RGB | null {
  const { data, width, height } = imageData;
  const [x, y, w, h] = bbox;
  const sx = Math.max(0, Math.min(width - 1, Math.round(x + w * 0.3)));
  const sy = Math.max(0, Math.min(height - 1, Math.round(y + h * 0.25)));
  const sw = Math.max(1, Math.min(width - sx, Math.round(w * 0.4)));
  const sh = Math.max(1, Math.min(height - sy, Math.round(h * 0.25)));

  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let yy = sy; yy < sy + sh; yy++) {
    let offset = (yy * width + sx) * 4;
    for (let xx = 0; xx < sw; xx++) {
      r += data[offset];
      g += data[offset + 1];
      b += data[offset + 2];
      offset += 4;
      count++;
    }
  }
  if (count === 0) return null;
  return [r / count, g / count, b / count];
}

function rgbToHueSat([r, g, b]: RGB): [number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let hue = 0;
  if (delta !== 0) {
    if (max === rn) hue = ((gn - bn) / delta) % 6;
    else if (max === gn) hue = (bn - rn) / delta + 2;
    else hue = (rn - gn) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  const sat = max === 0 ? 0 : delta / max;
  return [hue, sat];
}

/**
 * Distance in hue/saturation space rather than raw RGB. Broadcast lighting
 * and pitch shadow swing a jersey's brightness a lot without changing its
 * actual color — clustering on hue (with saturation as a secondary signal,
 * and brightness/value ignored entirely) is far more stable across a lit vs
 * shaded player than plain RGB Euclidean distance.
 */
function dist(a: RGB, b: RGB): number {
  const [h1, s1] = rgbToHueSat(a);
  const [h2, s2] = rgbToHueSat(b);
  const hueDiff = Math.abs(h1 - h2);
  const hueDist = (hueDiff > 180 ? 360 - hueDiff : hueDiff) / 180;
  const satDist = Math.abs(s1 - s2);
  return hueDist * 0.85 + satDist * 0.15;
}

/**
 * 2-means clustering over sampled jersey colors. Seeding from the previous
 * tick's centroids (when available) keeps cluster identity stable frame to
 * frame instead of flipping which cluster is "0" vs "1" every tick.
 */
export function clusterIntoTwoTeams(
  colors: RGB[],
  prevCentroids?: [RGB, RGB]
): { assignments: number[]; centroids: [RGB, RGB] } {
  if (colors.length === 0) {
    return { assignments: [], centroids: prevCentroids ?? [[255, 255, 255], [0, 0, 0]] };
  }
  if (colors.length === 1) {
    return { assignments: [0], centroids: prevCentroids ?? [colors[0], colors[0]] };
  }

  let centroids: [RGB, RGB] = prevCentroids ? [[...prevCentroids[0]], [...prevCentroids[1]]] : [colors[0], colors[1]];
  let assignments: number[] = new Array(colors.length).fill(0);

  for (let iter = 0; iter < 6; iter++) {
    assignments = colors.map((c) => (dist(c, centroids[0]) <= dist(c, centroids[1]) ? 0 : 1));

    const sums: [RGB, RGB] = [
      [0, 0, 0],
      [0, 0, 0],
    ];
    const counts = [0, 0];
    colors.forEach((c, i) => {
      const k = assignments[i];
      sums[k][0] += c[0];
      sums[k][1] += c[1];
      sums[k][2] += c[2];
      counts[k]++;
    });
    for (let k = 0; k < 2; k++) {
      if (counts[k] > 0) {
        centroids[k] = [sums[k][0] / counts[k], sums[k][1] / counts[k], sums[k][2] / counts[k]];
      }
    }
  }

  return { assignments, centroids };
}

export function rgbToCss([r, g, b]: RGB): string {
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}
