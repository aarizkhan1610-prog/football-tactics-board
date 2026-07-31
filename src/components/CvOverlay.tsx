import { useEffect, useRef } from "react";
import { useBoardStore } from "../store";
import { detectFrame, isPlausiblePersonBox, loadDetectionModel, type Detection } from "../cv/detector";
import { PersonTracker, type Track } from "../cv/tracker";
import { clusterIntoTwoTeams, rgbToCss, sampleTorsoColorFromBuffer, type RGB } from "../cv/teamColor";
import { HEATMAP_CELLS, HEATMAP_COLS, HEATMAP_ROWS } from "../cv/constants";

interface Props {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  width: number;
  height: number;
}

const DETECTION_INTERVAL_MS = 900;
// Detection + color sampling both run on a downscaled copy of the frame —
// running coco-ssd and getImageData at full broadcast resolution every tick
// was the main source of the jank; this caps the work per tick regardless of
// source video resolution.
const WORK_CANVAS_MAX_DIM = 640;
const HEATMAP_FLUSH_EVERY_N_TICKS = 5;

// --- Signal tuning (live "copilot" insights) ---
// Signals are EDGE-triggered: each fires once when its condition first becomes
// true, then stays quiet until the condition resets — so a sustained situation
// no longer spams the identical message every tick (the old behaviour).
const CONGESTION_MIN_PLAYERS = 4; // players clustered in one screen zone
const SURGE_MIN_DELTA = 3; // jump in on-screen players vs the rolling baseline
const SIGNAL_MIN_GAP_S = 6; // min video-seconds before the same signal can re-fire

const FRAME_SIDES = ["left", "centre", "right"] as const;

/** Map a heatmap column (0..COLS-1) to a coarse, honest screen-space zone. */
function frameSide(col: number): (typeof FRAME_SIDES)[number] {
  if (col < HEATMAP_COLS * 0.375) return "left";
  if (col < HEATMAP_COLS * 0.625) return "centre";
  return "right";
}

function drawTrack(ctx: CanvasRenderingContext2D, track: Track, color: string, scaleX: number, scaleY: number) {
  const [x, y, w, h] = track.bbox;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.strokeRect(x * scaleX, y * scaleY, w * scaleX, h * scaleY);
  ctx.fillStyle = color;
  ctx.font = "10px sans-serif";
  ctx.fillText(`#${track.id}`, x * scaleX + 2, y * scaleY - 4 < 10 ? y * scaleY + 12 : y * scaleY - 4);
}

export function CvOverlay({ videoRef, width, height }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const cvEnabled = useBoardStore((s) => s.cvEnabled);
  const setCvStatus = useBoardStore((s) => s.setCvStatus);
  const addCvSuggestion = useBoardStore((s) => s.addCvSuggestion);
  const recordAnalysisTick = useBoardStore((s) => s.recordAnalysisTick);
  const accumulateHeatmap = useBoardStore((s) => s.accumulateHeatmap);

  const trackerRef = useRef(new PersonTracker());
  const prevCentroidsRef = useRef<[RGB, RGB] | undefined>(undefined);
  // Per-signal edge-trigger state: whether the condition was active last tick,
  // and the video time it last fired (for the refractory gap).
  const signalStateRef = useRef<Record<string, { active: boolean; lastFiredT: number }>>({});
  // Rolling baseline of on-screen player count, for the "surge" signal.
  const baselineCountRef = useRef(0);
  const heatmapAccumRef = useRef<number[]>(new Array(HEATMAP_CELLS).fill(0));
  const tickCounterRef = useRef(0);
  const isProcessingRef = useRef(false);

  useEffect(() => {
    if (!cvEnabled) return;
    let cancelled = false;
    let intervalId: number | undefined;

    trackerRef.current.reset();
    prevCentroidsRef.current = undefined;
    signalStateRef.current = {};
    baselineCountRef.current = 0;
    heatmapAccumRef.current = new Array(HEATMAP_CELLS).fill(0);
    tickCounterRef.current = 0;
    isProcessingRef.current = false;

    setCvStatus("loading");
    loadDetectionModel()
      .then(() => {
        if (cancelled) return;
        setCvStatus("ready");

        intervalId = window.setInterval(async () => {
          // Skip this tick entirely if the previous one is still running —
          // prevents ticks piling up behind a slow inference and compounding lag.
          if (isProcessingRef.current) return;

          const video = videoRef.current;
          const displayCanvas = canvasRef.current;
          if (!video || !displayCanvas || video.paused || video.readyState < 2) return;
          if (!video.videoWidth || !video.videoHeight) return;

          isProcessingRef.current = true;
          try {
            if (!workCanvasRef.current) workCanvasRef.current = document.createElement("canvas");
            const workCanvas = workCanvasRef.current;
            const scale = Math.min(1, WORK_CANVAS_MAX_DIM / Math.max(video.videoWidth, video.videoHeight));
            const workWidth = Math.max(1, Math.round(video.videoWidth * scale));
            const workHeight = Math.max(1, Math.round(video.videoHeight * scale));
            if (workCanvas.width !== workWidth || workCanvas.height !== workHeight) {
              workCanvas.width = workWidth;
              workCanvas.height = workHeight;
            }
            const workCtx = workCanvas.getContext("2d", { willReadFrequently: true });
            if (!workCtx) return;
            workCtx.drawImage(video, 0, 0, workWidth, workHeight);

            let detections: Detection[];
            try {
              detections = await detectFrame(workCanvas);
            } catch (err) {
              const isTainted = err instanceof Error && err.name === "SecurityError";
              setCvStatus(
                "error",
                isTainted
                  ? "This video source blocks pixel access needed for detection (no CORS support). Try a local file instead."
                  : "Detection failed unexpectedly."
              );
              if (intervalId) window.clearInterval(intervalId);
              return;
            }
            if (cancelled) return;

            detections = detections.filter((d) => isPlausiblePersonBox(d.bbox, workHeight));

            const frameData = workCtx.getImageData(0, 0, workWidth, workHeight);

            const tracks = trackerRef.current.update(detections);
            const coloredTracks: { track: Track; color: RGB }[] = [];
            for (const track of tracks) {
              const color = sampleTorsoColorFromBuffer(frameData, track.bbox);
              if (color) coloredTracks.push({ track, color });
            }

            const { assignments, centroids } = clusterIntoTwoTeams(
              coloredTracks.map((t) => t.color),
              prevCentroidsRef.current
            );
            prevCentroidsRef.current = centroids;
            const colorA = rgbToCss(centroids[0]);
            const colorB = rgbToCss(centroids[1]);

            const displayCtx = displayCanvas.getContext("2d");
            if (!displayCtx) return;

            displayCtx.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
            const scaleX = displayCanvas.width / workWidth;
            const scaleY = displayCanvas.height / workHeight;

            let teamACount = 0;
            let teamBCount = 0;
            let teamAXSum = 0;
            let teamBXSum = 0;
            const tickHeatmap = new Array(HEATMAP_CELLS).fill(0);

            coloredTracks.forEach(({ track }, i) => {
              const team = assignments[i];
              const color = team === 0 ? colorA : colorB;
              drawTrack(displayCtx, track, color, scaleX, scaleY);

              const [tx, ty, tw, th] = track.bbox;
              const centerX = tx + tw / 2;
              const centerY = ty + th / 2;
              if (team === 0) {
                teamACount++;
                teamAXSum += centerX / workWidth;
              } else {
                teamBCount++;
                teamBXSum += centerX / workWidth;
              }

              const col = Math.min(HEATMAP_COLS - 1, Math.floor((centerX / workWidth) * HEATMAP_COLS));
              const row = Math.min(HEATMAP_ROWS - 1, Math.floor((centerY / workHeight) * HEATMAP_ROWS));
              tickHeatmap[row * HEATMAP_COLS + col]++;
            });

            recordAnalysisTick({
              teamACount,
              teamBCount,
              teamACenterX: teamACount > 0 ? teamAXSum / teamACount : 0,
              teamBCenterX: teamBCount > 0 ? teamBXSum / teamBCount : 0,
              colorA: teamACount > 0 ? colorA : null,
              colorB: teamBCount > 0 ? colorB : null,
            });

            heatmapAccumRef.current = heatmapAccumRef.current.map((v, idx) => v + tickHeatmap[idx]);
            tickCounterRef.current += 1;
            if (tickCounterRef.current >= HEATMAP_FLUSH_EVERY_N_TICKS) {
              accumulateHeatmap(heatmapAccumRef.current);
              heatmapAccumRef.current = new Array(HEATMAP_CELLS).fill(0);
              tickCounterRef.current = 0;
            }

            // --- Signal evaluation (edge-triggered) ---
            const t = video.currentTime;
            const tryFire = (
              key: string,
              active: boolean,
              build: () => { label: string; severity: number }
            ) => {
              const st = signalStateRef.current[key] ?? { active: false, lastFiredT: -Infinity };
              if (active && !st.active && t - st.lastFiredT >= SIGNAL_MIN_GAP_S) {
                const { label, severity } = build();
                addCvSuggestion(t, label, severity);
                st.lastFiredT = t;
              }
              st.active = active;
              signalStateRef.current[key] = st;
            };

            // Congestion: densest cluster per screen side. Keyed by side so play
            // shifting left→right re-fires, but a sustained cluster does not.
            const sideMax = [0, 0, 0];
            for (let c = 0; c < HEATMAP_CELLS; c++) {
              const side = FRAME_SIDES.indexOf(frameSide(c % HEATMAP_COLS));
              if (tickHeatmap[c] > sideMax[side]) sideMax[side] = tickHeatmap[c];
            }
            FRAME_SIDES.forEach((sideName, s) => {
              const n = sideMax[s];
              tryFire(`congestion:${sideName}`, n >= CONGESTION_MIN_PLAYERS, () => ({
                label: `${n} players converging in the ${sideName} of frame`,
                severity: n,
              }));
            });

            // Surge: a sharp rise in on-screen players vs the recent baseline —
            // play swinging into a crowded, likely-decisive phase.
            const totalPlayers = coloredTracks.length;
            const baseline = baselineCountRef.current;
            tryFire("surge", baseline > 0 && totalPlayers - baseline >= SURGE_MIN_DELTA, () => ({
              label: `Play building — ${totalPlayers} players now in view`,
              severity: Math.round(totalPlayers - baseline),
            }));
            baselineCountRef.current = baseline === 0 ? totalPlayers : baseline * 0.8 + totalPlayers * 0.2;
          } finally {
            isProcessingRef.current = false;
          }
        }, DETECTION_INTERVAL_MS);
      })
      .catch(() => {
        if (!cancelled) setCvStatus("error");
      });

    return () => {
      cancelled = true;
      if (intervalId) window.clearInterval(intervalId);
      const canvas = canvasRef.current;
      if (canvas) canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [cvEnabled, videoRef, setCvStatus, addCvSuggestion, recordAnalysisTick, accumulateHeatmap]);

  if (!cvEnabled) return null;

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
    />
  );
}
