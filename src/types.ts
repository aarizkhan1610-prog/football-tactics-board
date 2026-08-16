export type Tool = "select" | "pen" | "line" | "arrow" | "rect" | "ellipse" | "text";

export type TeamSide = "home" | "away";

export interface Player {
  id: string;
  name: string;
  number: number;
  position: string;
}

export interface Team {
  id: TeamSide;
  name: string;
  color: string;
  players: Player[];
}

interface BaseShape {
  id: string;
  color: string;
  strokeWidth: number;
}

export interface PenShape extends BaseShape {
  type: "pen";
  points: number[];
}

export interface LineShape extends BaseShape {
  type: "line" | "arrow";
  points: number[];
}

export interface RectShape extends BaseShape {
  type: "rect";
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EllipseShape extends BaseShape {
  type: "ellipse";
  x: number;
  y: number;
  radiusX: number;
  radiusY: number;
}

export interface TextShape extends BaseShape {
  type: "text";
  x: number;
  y: number;
  text: string;
}

export interface PlayerMarkerShape extends BaseShape {
  type: "player";
  x: number;
  y: number;
  playerId: string;
  team: TeamSide;
  label: string;
}

export type Shape =
  | PenShape
  | LineShape
  | RectShape
  | EllipseShape
  | TextShape
  | PlayerMarkerShape;

export interface Bookmark {
  id: string;
  label: string;
  videoTime: number;
  shapes: Shape[];
}

export const MOMENT_CATEGORIES = [
  "Turnover",
  "Pressing Trigger",
  "Defensive Error",
  "Set Piece",
  "Chance Created",
  "Tactical Change",
  "Goal",
] as const;

export type MomentCategory = (typeof MOMENT_CATEGORIES)[number];

export interface KeyMoment {
  id: string;
  category: MomentCategory;
  videoTime: number;
  note: string;
}

/**
 * A pre-computed, timestamped insight replayed against the playhead. Derived
 * once from a completed offline analysis (detected events + activity surges),
 * so the live insight strip is driven by the strong pipeline — no in-browser
 * inference.
 */
export interface InsightMarker {
  id: string;
  videoTime: number;
  label: string;
  /** Relative importance for ranking/capping in the UI (higher = more notable). */
  severity: number;
  kind: "event" | "surge";
}

/** An event auto-detected by the backend CV pipeline for a stored match. */
export interface DetectedEvent {
  id: string;
  videoTime: number;
  type: string;
  team: "A" | "B" | null;
}

/** Screen-space aggregates from a completed backend analysis of a stored match. */
export interface TeamSplit {
  color: string;
  label: string;
  presencePct: number;
  heatmap: number[];
}

/** One tracked player at one frame, in normalized pitch coords (0..1). */
export interface TrackPlayer {
  id: number;
  team: "A" | "B";
  x: number;
  y: number;
}

export interface TrackFrame {
  t: number;
  players: TrackPlayer[];
  ball?: { x: number; y: number };
}

/** Per-frame tracks written by the CV service, for the animated radar. */
export interface TracksDoc {
  fps: number;
  pitch: { length: number; width: number };
  frames: TrackFrame[];
}

export interface MatchAnalysis {
  framesAnalyzed: number;
  avgPlayers: number;
  detectionCounts: Record<string, number>;
  heatmap: number[];
  activity: [number, number][];
  modelsReady: boolean;
  teamA: TeamSplit | null;
  teamB: TeamSplit | null;
  /** Present only when pitch.pt produced a homography: real pitch-space density. */
  pitchHeatmap: number[] | null;
  /** Fraction of analyzed frames that were successfully calibrated (0..1). */
  calibratedFrac: number;
}
