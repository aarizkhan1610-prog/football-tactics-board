import type { MomentCategory } from "./types";

export const CATEGORY_COLORS: Record<MomentCategory, string> = {
  Turnover: "#f59e0b",
  "Pressing Trigger": "#22d3ee",
  "Defensive Error": "#ef4444",
  "Set Piece": "#a855f7",
  "Chance Created": "#22c55e",
  "Tactical Change": "#3b82f6",
  Goal: "#ffd400",
};

export function formatTime(t: number): string {
  if (!Number.isFinite(t)) return "0:00";
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60)
    .toString()
    .padStart(2, "0");
  return `${m}:${s}`;
}
