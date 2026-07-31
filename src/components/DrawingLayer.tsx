import { useEffect, useRef, useState } from "react";
import { Stage, Layer, Line, Arrow, Rect, Ellipse, Text, Circle, Group } from "react-konva";
import type Konva from "konva";
import { useBoardStore } from "../store";
import type { Shape, Team } from "../types";

interface Props {
  width: number;
  height: number;
  /** When false the layer only displays existing shapes and ignores pointer input. */
  interactive: boolean;
}

function genId() {
  return crypto.randomUUID();
}

function bakeOffset(shape: Shape, dx: number, dy: number): Shape {
  // Narrow on `points` rather than `type`: LineShape's discriminant is itself a
  // union ("line" | "arrow"), which TS can't fully narrow out of the union via
  // equality checks, leaving x/y access on the else branch unsound.
  if ("points" in shape) {
    return { ...shape, points: shape.points.map((v, i) => (i % 2 === 0 ? v + dx : v + dy)) };
  }
  return { ...shape, x: shape.x + dx, y: shape.y + dy };
}

function findPlayer(shape: Shape, teams: Team[]) {
  if (shape.type !== "player") return null;
  const team = teams.find((t) => t.id === shape.team);
  return team?.players.find((p) => p.id === shape.playerId) ?? null;
}

function renderShapeNode(shape: Shape, isSelected: boolean, teams: Team[]) {
  switch (shape.type) {
    case "pen":
      return (
        <Line
          points={shape.points}
          stroke={shape.color}
          strokeWidth={shape.strokeWidth}
          lineCap="round"
          lineJoin="round"
          tension={0.4}
          hitStrokeWidth={20}
        />
      );
    case "line":
      return (
        <Line
          points={shape.points}
          stroke={shape.color}
          strokeWidth={shape.strokeWidth}
          hitStrokeWidth={20}
          dash={isSelected ? [8, 4] : undefined}
        />
      );
    case "arrow":
      return (
        <Arrow
          points={shape.points}
          stroke={shape.color}
          fill={shape.color}
          strokeWidth={shape.strokeWidth}
          pointerLength={12}
          pointerWidth={12}
          hitStrokeWidth={20}
        />
      );
    case "rect":
      return (
        <Rect
          x={shape.x}
          y={shape.y}
          width={shape.width}
          height={shape.height}
          stroke={shape.color}
          strokeWidth={shape.strokeWidth}
          dash={isSelected ? [8, 4] : undefined}
        />
      );
    case "ellipse":
      return (
        <Ellipse
          x={shape.x}
          y={shape.y}
          radiusX={shape.radiusX}
          radiusY={shape.radiusY}
          stroke={shape.color}
          strokeWidth={shape.strokeWidth}
          dash={isSelected ? [8, 4] : undefined}
        />
      );
    case "text":
      return <Text x={shape.x} y={shape.y} text={shape.text} fill={shape.color} fontSize={18} fontStyle="bold" />;
    case "player": {
      const player = findPlayer(shape, teams);
      return (
        <>
          <Circle
            x={shape.x}
            y={shape.y}
            radius={17}
            fill={shape.color}
            stroke={isSelected ? "#ffffff" : "rgba(255,255,255,0.65)"}
            strokeWidth={isSelected ? 3 : 1.5}
            shadowColor="black"
            shadowBlur={6}
            shadowOpacity={0.5}
          />
          <Text
            x={shape.x - 17}
            y={shape.y - 7}
            width={34}
            align="center"
            text={shape.label}
            fill="#ffffff"
            fontSize={13}
            fontStyle="bold"
          />
          {player && (
            <Text
              x={shape.x - 40}
              y={shape.y + 20}
              width={80}
              align="center"
              text={player.name.split(" ").slice(-1)[0]}
              fill="#e5e7eb"
              fontSize={11}
            />
          )}
        </>
      );
    }
    default:
      return null;
  }
}

export function DrawingLayer({ width, height, interactive }: Props) {
  const tool = useBoardStore((s) => s.tool);
  const color = useBoardStore((s) => s.color);
  const strokeWidth = useBoardStore((s) => s.strokeWidth);
  const shapes = useBoardStore((s) => s.shapes);
  const addShape = useBoardStore((s) => s.addShape);
  const updateShape = useBoardStore((s) => s.updateShape);
  const removeShape = useBoardStore((s) => s.removeShape);
  const selectedShapeId = useBoardStore((s) => s.selectedShapeId);
  const selectShape = useBoardStore((s) => s.selectShape);
  const teams = useBoardStore((s) => s.teams);

  const [draft, setDraft] = useState<Shape | null>(null);
  const isDrawing = useRef(false);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
      if ((e.key === "Delete" || e.key === "Backspace") && selectedShapeId) {
        removeShape(selectedShapeId);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedShapeId, removeShape]);

  const handleSelect = (shape: Shape) => {
    if (tool !== "select") return;
    selectShape(shape.id);
  };

  const handleDragEnd = (shape: Shape, e: Konva.KonvaEventObject<DragEvent>) => {
    const dx = e.target.x();
    const dy = e.target.y();
    e.target.position({ x: 0, y: 0 });
    updateShape(shape.id, bakeOffset(shape, dx, dy));
  };

  const handleMouseDown = (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    if (tool === "select") {
      if (e.target === e.target.getStage()) {
        selectShape(null);
      }
      return;
    }
    const stage = e.target.getStage();
    const pos = stage?.getPointerPosition();
    if (!pos) return;
    const id = genId();
    if (tool === "text") {
      const text = window.prompt("Label text:");
      if (text) addShape({ id, type: "text", x: pos.x, y: pos.y, text, color, strokeWidth });
      return;
    }
    isDrawing.current = true;
    if (tool === "pen") {
      setDraft({ id, type: "pen", points: [pos.x, pos.y], color, strokeWidth });
    } else if (tool === "line" || tool === "arrow") {
      setDraft({ id, type: tool, points: [pos.x, pos.y, pos.x, pos.y], color, strokeWidth });
    } else if (tool === "rect") {
      setDraft({ id, type: "rect", x: pos.x, y: pos.y, width: 0, height: 0, color, strokeWidth });
    } else if (tool === "ellipse") {
      setDraft({ id, type: "ellipse", x: pos.x, y: pos.y, radiusX: 0, radiusY: 0, color, strokeWidth });
    }
  };

  const handleMouseMove = (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    if (!isDrawing.current || !draft) return;
    const stage = e.target.getStage();
    const pos = stage?.getPointerPosition();
    if (!pos) return;
    if (draft.type === "pen") {
      setDraft({ ...draft, points: [...draft.points, pos.x, pos.y] });
    } else if (draft.type === "line" || draft.type === "arrow") {
      setDraft({ ...draft, points: [draft.points[0], draft.points[1], pos.x, pos.y] });
    } else if (draft.type === "rect") {
      setDraft({ ...draft, width: pos.x - draft.x, height: pos.y - draft.y });
    } else if (draft.type === "ellipse") {
      setDraft({ ...draft, radiusX: Math.abs(pos.x - draft.x), radiusY: Math.abs(pos.y - draft.y) });
    }
  };

  const handleMouseUp = () => {
    if (!isDrawing.current) return;
    isDrawing.current = false;
    if (draft) {
      let valid = true;
      if (draft.type === "rect" && (Math.abs(draft.width) < 3 || Math.abs(draft.height) < 3)) valid = false;
      if (draft.type === "ellipse" && (draft.radiusX < 3 || draft.radiusY < 3)) valid = false;
      if (draft.type === "pen" && draft.points.length < 4) valid = false;
      if (draft.type === "line" || draft.type === "arrow") {
        const dx = draft.points[2] - draft.points[0];
        const dy = draft.points[3] - draft.points[1];
        if (Math.hypot(dx, dy) < 3) valid = false;
      }
      if (valid) addShape(draft);
      setDraft(null);
    }
  };

  return (
    <Stage
      width={width}
      height={height}
      listening={interactive}
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: interactive ? "auto" : "none",
        cursor: tool === "select" ? "default" : "crosshair",
      }}
      onMouseDown={interactive ? handleMouseDown : undefined}
      onMouseMove={interactive ? handleMouseMove : undefined}
      onMouseUp={interactive ? handleMouseUp : undefined}
      onTouchStart={interactive ? handleMouseDown : undefined}
      onTouchMove={interactive ? handleMouseMove : undefined}
      onTouchEnd={interactive ? handleMouseUp : undefined}
    >
      <Layer>
        {shapes.map((shape) => (
          <Group
            key={shape.id}
            draggable={interactive && tool === "select"}
            onClick={() => handleSelect(shape)}
            onTap={() => handleSelect(shape)}
            onDragEnd={(e) => handleDragEnd(shape, e)}
          >
            {renderShapeNode(shape, shape.id === selectedShapeId, teams)}
          </Group>
        ))}
        {draft && renderShapeNode(draft, false, teams)}
      </Layer>
    </Stage>
  );
}
