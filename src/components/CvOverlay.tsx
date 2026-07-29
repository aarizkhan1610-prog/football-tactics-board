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
const DENSITY_THRESHOLD = 4;
const SUGGESTION_COOLDOWN_MS = 5000;
const HEATMAP_FLUSH_EVERY_N_TICKS = 5;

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
  const lastDensitySuggestionAt = useRef(0);
  const heatmapAccumRef = useRef<number[]>(new Array(HEATMAP_CELLS).fill(0));
  const tickCounterRef = useRef(0);
  const isProcessingRef = useRef(false);

  useEffect(() => {
    if (!cvEnabled) return;
    let cancelled = false;
    let intervalId: number | undefined;

    trackerRef.current.reset();
    prevCentroidsRef.current = undefined;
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

            detections = detections.filter((d) => isPlausiblePersonBox(d.bbox, workWidth, workHeight));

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

            const maxCell = Math.max(0, ...tickHeatmap);
            const now = Date.now();
            if (maxCell >= DENSITY_THRESHOLD && now - lastDensitySuggestionAt.current > SUGGESTION_COOLDOWN_MS) {
              lastDensitySuggestionAt.current = now;
              addCvSuggestion(video.currentTime, "High player density in one area — possible press or congestion");
            }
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
