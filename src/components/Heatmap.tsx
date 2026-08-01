import { useEffect, useRef } from "react";

interface Props {
  grid: number[];
  cols: number;
  rows: number;
  width?: number;
  height?: number;
  /** When true, draw top-down pitch markings behind the density — a radar view.
   *  The grid is assumed to be in normalized pitch space (length x width). */
  pitch?: boolean;
}

// Draw standard pitch markings over the full canvas (x = length, y = width),
// using roboflow SoccerPitchConfiguration proportions (12000 x 7000 cm).
function drawPitchLines(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 1;

  // Outer boundary + halfway line.
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
  ctx.beginPath();
  ctx.moveTo(w / 2, 0);
  ctx.lineTo(w / 2, h);
  ctx.stroke();

  // Centre circle (radius 915cm on a 7000cm-wide pitch).
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, (915 / 7000) * h, 0, Math.PI * 2);
  ctx.stroke();

  // Penalty boxes (2015cm deep, 4100cm wide, centred on the width).
  const boxDepth = (2015 / 12000) * w;
  const boxTop = ((7000 - 4100) / 2 / 7000) * h;
  const boxH = (4100 / 7000) * h;
  ctx.strokeRect(0.5, boxTop, boxDepth, boxH);
  ctx.strokeRect(w - boxDepth - 0.5, boxTop, boxDepth, boxH);
}

export function Heatmap({ grid, cols, rows, width = 260, height = 150, pitch = false }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const max = Math.max(1, ...grid);
    const cellW = width / cols;
    const cellH = height / rows;

    ctx.fillStyle = pitch ? "#0d2e1a" : "#0f1115";
    ctx.fillRect(0, 0, width, height);

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const v = grid[row * cols + col] ?? 0;
        const intensity = v / max;
        if (intensity <= 0) continue;
        ctx.fillStyle = `rgba(255, 212, 0, ${Math.min(0.9, 0.15 + intensity * 0.75)})`;
        ctx.fillRect(col * cellW, row * cellH, cellW, cellH);
      }
    }

    if (pitch) {
      drawPitchLines(ctx, width, height);
    } else {
      ctx.strokeStyle = "rgba(255,255,255,0.15)";
      ctx.strokeRect(0, 0, width, height);
    }
  }, [grid, cols, rows, width, height, pitch]);

  return <canvas ref={canvasRef} width={width} height={height} className="heatmap-canvas" />;
}
