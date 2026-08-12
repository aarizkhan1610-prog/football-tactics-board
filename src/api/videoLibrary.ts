import type { TracksDoc } from "../types";

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "http://localhost:4000";

export interface LibraryVideo {
  id: string;
  title: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number | null;
  createdAt: string;
}

export async function listLibraryVideos(): Promise<LibraryVideo[]> {
  const res = await fetch(`${API_BASE}/api/videos`);
  if (!res.ok) throw new Error("Failed to load match library");
  return res.json();
}

export async function uploadLibraryVideo(file: File, title: string): Promise<LibraryVideo> {
  const form = new FormData();
  form.append("video", file);
  form.append("title", title);
  const res = await fetch(`${API_BASE}/api/videos`, { method: "POST", body: form });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as { error?: string });
    throw new Error(body.error || "Upload failed");
  }
  return res.json();
}

export async function deleteLibraryVideo(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/videos/${id}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error("Delete failed");
}

export function updateLibraryVideoDuration(id: string, durationSeconds: number): void {
  fetch(`${API_BASE}/api/videos/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ durationSeconds }),
  }).catch(() => {});
}

export function getStreamUrl(id: string): string {
  return `${API_BASE}/api/videos/${id}/stream`;
}

export interface AnalysisEvent {
  t: number;
  type: string;
  team?: "A" | "B" | null;
  pitch_xy?: [number, number] | null;
}

export interface TeamInfo {
  color: string;
  label: string;
}

export interface AnalysisSummary {
  models_ready?: boolean;
  tracks_path?: string | null;
  teams?: { A: TeamInfo; B: TeamInfo };
  summary?: {
    events?: AnalysisEvent[];
    frames_analyzed?: number;
    avg_players?: number;
    detection_counts?: Record<string, number>;
    heatmap?: number[];
    activity?: [number, number][];
    possession_pct?: { A: number; B: number };
    heatmap_a?: number[];
    heatmap_b?: number[];
    pitch_calibrated?: boolean;
    calibrated_frac?: number;
    pitch_heatmap?: number[];
  };
}

export interface AnalysisStatus {
  status: "none" | "queued" | "running" | "done" | "error";
  progress?: number;
  error?: string | null;
  summary?: AnalysisSummary | null;
}

export async function startAnalysis(id: string): Promise<AnalysisStatus> {
  const res = await fetch(`${API_BASE}/api/videos/${id}/analyze`, { method: "POST" });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as { error?: string });
    throw new Error(body.error || "Could not start analysis");
  }
  return res.json();
}

export async function getAnalysis(id: string): Promise<AnalysisStatus> {
  const res = await fetch(`${API_BASE}/api/videos/${id}/analysis`);
  if (!res.ok) throw new Error("Could not fetch analysis");
  return res.json();
}

export async function getTracks(id: string): Promise<TracksDoc | null> {
  const res = await fetch(`${API_BASE}/api/videos/${id}/tracks`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Could not fetch tracks");
  return res.json();
}

export async function exportHighlights(id: string, moments: { t: number }[]): Promise<Blob> {
  const res = await fetch(`${API_BASE}/api/videos/${id}/clips`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ moments }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as { error?: string });
    throw new Error(body.error || "Clip export failed");
  }
  return res.blob();
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
