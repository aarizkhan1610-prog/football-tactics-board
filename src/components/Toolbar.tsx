import { useBoardStore } from "../store";
import type { Tool } from "../types";

const TOOLS: { id: Tool; label: string; icon: string }[] = [
  { id: "select", label: "Select / Move", icon: "↖" },
  { id: "pen", label: "Freehand", icon: "✏" },
  { id: "line", label: "Line", icon: "╱" },
  { id: "arrow", label: "Arrow", icon: "➜" },
  { id: "rect", label: "Rectangle", icon: "▭" },
  { id: "ellipse", label: "Ellipse", icon: "◯" },
  { id: "text", label: "Text label", icon: "T" },
];

const COLORS = ["#ffd400", "#22c55e", "#ef4444", "#3b82f6", "#ffffff", "#a855f7"];

export function Toolbar() {
  const tool = useBoardStore((s) => s.tool);
  const setTool = useBoardStore((s) => s.setTool);
  const color = useBoardStore((s) => s.color);
  const setColor = useBoardStore((s) => s.setColor);
  const strokeWidth = useBoardStore((s) => s.strokeWidth);
  const setStrokeWidth = useBoardStore((s) => s.setStrokeWidth);
  const undo = useBoardStore((s) => s.undo);
  const redo = useBoardStore((s) => s.redo);
  const clearBoard = useBoardStore((s) => s.clearBoard);
  const past = useBoardStore((s) => s.past);
  const future = useBoardStore((s) => s.future);
  const selectedShapeId = useBoardStore((s) => s.selectedShapeId);
  const removeShape = useBoardStore((s) => s.removeShape);

  return (
    <div className="toolbar">
      <div className="toolbar-group">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            className={`tool-btn ${tool === t.id ? "active" : ""}`}
            title={t.label}
            onClick={() => setTool(t.id)}
          >
            {t.icon}
          </button>
        ))}
      </div>

      <div className="toolbar-group">
        {COLORS.map((c) => (
          <button
            key={c}
            className={`color-swatch ${color === c ? "active" : ""}`}
            style={{ background: c }}
            title={c}
            onClick={() => setColor(c)}
          />
        ))}
        <input
          type="color"
          className="color-picker"
          value={color}
          onChange={(e) => setColor(e.target.value)}
          title="Custom color"
        />
      </div>

      <div className="toolbar-group">
        <label className="stroke-label">
          Width
          <input
            type="range"
            min={1}
            max={10}
            value={strokeWidth}
            onChange={(e) => setStrokeWidth(Number(e.target.value))}
          />
        </label>
      </div>

      <div className="toolbar-group">
        <button className="btn" disabled={past.length === 0} onClick={undo} title="Undo">
          ↺ Undo
        </button>
        <button className="btn" disabled={future.length === 0} onClick={redo} title="Redo">
          ↻ Redo
        </button>
        <button
          className="btn"
          disabled={!selectedShapeId}
          onClick={() => selectedShapeId && removeShape(selectedShapeId)}
          title="Delete selected shape"
        >
          🗑 Delete
        </button>
        <button className="btn btn-danger" onClick={clearBoard} title="Clear all drawings">
          Clear board
        </button>
      </div>
    </div>
  );
}
