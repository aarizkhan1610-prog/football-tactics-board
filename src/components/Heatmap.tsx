import { useEffect, useRef } from "react";

interface Props {
  grid: number[];
  cols: number;
  rows: number;
  width?: number;
  height?: number;
}

export function Heatmap({ grid, cols, rows, width = 260, height = 150 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const max = Math.max(1, ...grid);
    const cellW = width / cols;
    const cellH = height / rows;

    ctx.fillStyle = "#0f1115";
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

    ctx.strokeStyle = "rgba(255,255,255,0.15)";
    ctx.strokeRect(0, 0, width, height);
  }, [grid, cols, rows, width, height]);

  return <canvas ref={canvasRef} width={width} height={height} className="heatmap-canvas" />;
}
