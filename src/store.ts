import { create } from "zustand";
import type { Bookmark, CvSuggestion, DetectedEvent, KeyMoment, MatchAnalysis, MomentCategory, Shape, Team, Tool } from "./types";
import { TEAMS as SAMPLE_TEAMS } from "./data/sampleData";
import { fetchLiveTeams } from "./api/buildTeamData";
import { HEATMAP_CELLS } from "./cv/constants";

interface AnalysisTick {
  teamACount: number;
  teamBCount: number;
  teamACenterX: number;
  teamBCenterX: number;
  colorA: string | null;
  colorB: string | null;
}

const BOOKMARKS_KEY = "ftb.bookmarks";
const LIVE_TEAMS_KEY = "ftb.liveTeams";
const KEY_MOMENTS_KEY = "ftb.keyMoments";

// Backstop against repeats: drop an identical suggestion label if one was
// already logged within this many seconds of video time. The signal layer is
// edge-triggered too, so this only catches genuine near-duplicates.
const SUGGESTION_DEDUP_WINDOW_S = 8;

function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function persistJSON(key: string, value: unknown) {
  localStorage.setItem(key, JSON.stringify(value));
}

interface LiveTeamsCache {
  teams: Team[];
  loadedAt: string;
}

interface BoardState {
  tool: Tool;
  color: string;
  strokeWidth: number;
  shapes: Shape[];
  past: Shape[][];
  future: Shape[][];
  selectedShapeId: string | null;
  bookmarks: Bookmark[];
  videoTime: number;
  videoDuration: number;
  seekTarget: number | null;
  stageSize: { width: number; height: number };

  teams: Team[];
  dataSource: "sample" | "live";
  liveDataMeta: { loadedAt: string } | null;
  isLoadingLiveData: boolean;
  liveDataError: string | null;
  loadLiveData: () => Promise<void>;
  resetToSampleData: () => void;

  keyMoments: KeyMoment[];
  addKeyMoment: (category: MomentCategory) => void;
  updateKeyMomentNote: (id: string, note: string) => void;
  removeKeyMoment: (id: string) => void;
  clearKeyMoments: () => void;

  cvEnabled: boolean;
  cvStatus: "idle" | "loading" | "ready" | "error";
  cvErrorMessage: string | null;
  setCvEnabled: (enabled: boolean) => void;
  setCvStatus: (status: "idle" | "loading" | "ready" | "error", message?: string) => void;
  cvSuggestions: CvSuggestion[];
  addCvSuggestion: (videoTime: number, label: string, severity?: number) => void;
  dismissCvSuggestion: (id: string) => void;

  detectedEvents: DetectedEvent[];
  setDetectedEvents: (events: DetectedEvent[]) => void;
  clearDetectedEvents: () => void;

  matchAnalysis: MatchAnalysis | null;
  setMatchAnalysis: (analysis: MatchAnalysis | null) => void;

  insightsTicks: number;
  insightsTeamAForwardSum: number;
  insightsTeamBForwardSum: number;
  insightsTeamACountSum: number;
  insightsTeamBCountSum: number;
  insightsLiveTeamACount: number;
  insightsLiveTeamBCount: number;
  insightsTeamAColor: string | null;
  insightsTeamBColor: string | null;
  insightsHeatmap: number[];
  recordAnalysisTick: (tick: AnalysisTick) => void;
  accumulateHeatmap: (delta: number[]) => void;
  resetInsights: () => void;

  drawingMode: boolean;
  setDrawingMode: (on: boolean) => void;

  setTool: (tool: Tool) => void;
  setColor: (color: string) => void;
  setStrokeWidth: (width: number) => void;
  addShape: (shape: Shape) => void;
  updateShape: (id: string, patch: Partial<Shape>) => void;
  removeShape: (id: string) => void;
  setShapes: (shapes: Shape[]) => void;
  selectShape: (id: string | null) => void;
  undo: () => void;
  redo: () => void;
  clearBoard: () => void;

  addBookmark: (label: string) => void;
  restoreBookmark: (id: string) => void;
  deleteBookmark: (id: string) => void;

  setVideoTime: (time: number) => void;
  setVideoDuration: (duration: number) => void;
  requestSeek: (time: number) => void;
  clearSeekRequest: () => void;
  setStageSize: (size: { width: number; height: number }) => void;
}

const initialLiveCache = loadJSON<LiveTeamsCache | null>(LIVE_TEAMS_KEY, null);

export const useBoardStore = create<BoardState>((set, get) => ({
  tool: "select",
  color: "#ffd400",
  strokeWidth: 3,
  shapes: [],
  past: [],
  future: [],
  selectedShapeId: null,
  bookmarks: loadJSON(BOOKMARKS_KEY, []),
  videoTime: 0,
  videoDuration: 0,
  seekTarget: null,
  stageSize: { width: 800, height: 450 },

  teams: initialLiveCache?.teams ?? SAMPLE_TEAMS,
  dataSource: initialLiveCache ? "live" : "sample",
  liveDataMeta: initialLiveCache ? { loadedAt: initialLiveCache.loadedAt } : null,
  isLoadingLiveData: false,
  liveDataError: null,

  loadLiveData: async () => {
    set({ isLoadingLiveData: true, liveDataError: null });
    try {
      const { home, away, loadedAt } = await fetchLiveTeams();
      const teams = [home, away];
      persistJSON(LIVE_TEAMS_KEY, { teams, loadedAt });
      set({
        teams,
        dataSource: "live",
        liveDataMeta: { loadedAt },
        isLoadingLiveData: false,
      });
    } catch (err) {
      set({
        isLoadingLiveData: false,
        liveDataError: err instanceof Error ? err.message : "Failed to load live data",
      });
    }
  },

  resetToSampleData: () =>
    set({ teams: SAMPLE_TEAMS, dataSource: "sample", liveDataMeta: null, liveDataError: null }),

  keyMoments: loadJSON(KEY_MOMENTS_KEY, []),

  addKeyMoment: (category) => {
    const moment: KeyMoment = {
      id: crypto.randomUUID(),
      category,
      videoTime: get().videoTime,
      note: "",
    };
    const next = [...get().keyMoments, moment];
    persistJSON(KEY_MOMENTS_KEY, next);
    set({ keyMoments: next });
  },

  updateKeyMomentNote: (id, note) => {
    const next = get().keyMoments.map((m) => (m.id === id ? { ...m, note } : m));
    persistJSON(KEY_MOMENTS_KEY, next);
    set({ keyMoments: next });
  },

  removeKeyMoment: (id) => {
    const next = get().keyMoments.filter((m) => m.id !== id);
    persistJSON(KEY_MOMENTS_KEY, next);
    set({ keyMoments: next });
  },

  clearKeyMoments: () => {
    persistJSON(KEY_MOMENTS_KEY, []);
    set({ keyMoments: [] });
  },

  cvEnabled: false,
  cvStatus: "idle",
  cvErrorMessage: null,
  setCvEnabled: (cvEnabled) => {
    if (cvEnabled) get().resetInsights();
    set({ cvEnabled, cvStatus: cvEnabled ? "loading" : "idle", cvErrorMessage: null });
  },
  setCvStatus: (cvStatus, message) => set({ cvStatus, cvErrorMessage: message ?? null }),
  cvSuggestions: [],
  addCvSuggestion: (videoTime, label, severity = 1) => {
    set((s) => {
      const isDuplicate = s.cvSuggestions.some(
        (sg) => sg.label === label && Math.abs(sg.videoTime - videoTime) < SUGGESTION_DEDUP_WINDOW_S
      );
      if (isDuplicate) return s;
      const suggestion: CvSuggestion = { id: crypto.randomUUID(), videoTime, label, severity };
      return { cvSuggestions: [...s.cvSuggestions, suggestion].slice(-15) };
    });
  },
  dismissCvSuggestion: (id) => set((s) => ({ cvSuggestions: s.cvSuggestions.filter((sg) => sg.id !== id) })),

  detectedEvents: [],
  setDetectedEvents: (detectedEvents) => set({ detectedEvents }),
  clearDetectedEvents: () => set({ detectedEvents: [] }),

  matchAnalysis: null,
  setMatchAnalysis: (matchAnalysis) => set({ matchAnalysis }),

  insightsTicks: 0,
  insightsTeamAForwardSum: 0,
  insightsTeamBForwardSum: 0,
  insightsTeamACountSum: 0,
  insightsTeamBCountSum: 0,
  insightsLiveTeamACount: 0,
  insightsLiveTeamBCount: 0,
  insightsTeamAColor: null,
  insightsTeamBColor: null,
  insightsHeatmap: new Array(HEATMAP_CELLS).fill(0),

  recordAnalysisTick: (tick) =>
    set((s) => ({
      insightsTicks: s.insightsTicks + 1,
      insightsTeamAForwardSum: s.insightsTeamAForwardSum + tick.teamACenterX * tick.teamACount,
      insightsTeamBForwardSum: s.insightsTeamBForwardSum + tick.teamBCenterX * tick.teamBCount,
      insightsTeamACountSum: s.insightsTeamACountSum + tick.teamACount,
      insightsTeamBCountSum: s.insightsTeamBCountSum + tick.teamBCount,
      insightsLiveTeamACount: tick.teamACount,
      insightsLiveTeamBCount: tick.teamBCount,
      insightsTeamAColor: tick.colorA ?? s.insightsTeamAColor,
      insightsTeamBColor: tick.colorB ?? s.insightsTeamBColor,
    })),

  accumulateHeatmap: (delta) =>
    set((s) => ({ insightsHeatmap: s.insightsHeatmap.map((v, i) => v + (delta[i] ?? 0)) })),

  resetInsights: () =>
    set({
      insightsTicks: 0,
      insightsTeamAForwardSum: 0,
      insightsTeamBForwardSum: 0,
      insightsTeamACountSum: 0,
      insightsTeamBCountSum: 0,
      insightsLiveTeamACount: 0,
      insightsLiveTeamBCount: 0,
      insightsTeamAColor: null,
      insightsTeamBColor: null,
      insightsHeatmap: new Array(HEATMAP_CELLS).fill(0),
      cvSuggestions: [],
    }),

  drawingMode: false,
  setDrawingMode: (on) => set({ drawingMode: on, selectedShapeId: on ? get().selectedShapeId : null }),

  setTool: (tool) => set({ tool, selectedShapeId: null }),
  setColor: (color) => set({ color }),
  setStrokeWidth: (strokeWidth) => set({ strokeWidth }),

  addShape: (shape) =>
    set((s) => ({
      shapes: [...s.shapes, shape],
      past: [...s.past, s.shapes],
      future: [],
    })),

  updateShape: (id, patch) =>
    set((s) => ({
      shapes: s.shapes.map((sh) => (sh.id === id ? ({ ...sh, ...patch } as Shape) : sh)),
    })),

  removeShape: (id) =>
    set((s) => ({
      shapes: s.shapes.filter((sh) => sh.id !== id),
      past: [...s.past, s.shapes],
      future: [],
      selectedShapeId: s.selectedShapeId === id ? null : s.selectedShapeId,
    })),

  setShapes: (shapes) => set({ shapes, past: [], future: [], selectedShapeId: null }),

  selectShape: (id) => set({ selectedShapeId: id }),

  undo: () => {
    const { past, shapes, future } = get();
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    set({
      shapes: previous,
      past: past.slice(0, -1),
      future: [shapes, ...future],
      selectedShapeId: null,
    });
  },

  redo: () => {
    const { future, shapes, past } = get();
    if (future.length === 0) return;
    const next = future[0];
    set({
      shapes: next,
      future: future.slice(1),
      past: [...past, shapes],
      selectedShapeId: null,
    });
  },

  clearBoard: () =>
    set((s) => ({
      shapes: [],
      past: s.shapes.length ? [...s.past, s.shapes] : s.past,
      future: [],
      selectedShapeId: null,
    })),

  addBookmark: (label) => {
    const { shapes, videoTime, bookmarks } = get();
    const bookmark: Bookmark = {
      id: crypto.randomUUID(),
      label,
      videoTime,
      shapes,
    };
    const next = [...bookmarks, bookmark];
    persistJSON(BOOKMARKS_KEY, next);
    set({ bookmarks: next });
  },

  restoreBookmark: (id) => {
    const bookmark = get().bookmarks.find((b) => b.id === id);
    if (!bookmark) return;
    set({
      shapes: bookmark.shapes,
      past: [],
      future: [],
      selectedShapeId: null,
      videoTime: bookmark.videoTime,
      seekTarget: bookmark.videoTime,
    });
  },

  deleteBookmark: (id) => {
    const next = get().bookmarks.filter((b) => b.id !== id);
    persistJSON(BOOKMARKS_KEY, next);
    set({ bookmarks: next });
  },

  setVideoTime: (videoTime) => set({ videoTime }),
  setVideoDuration: (videoDuration) => set({ videoDuration }),
  requestSeek: (time) => set({ seekTarget: time }),
  clearSeekRequest: () => set({ seekTarget: null }),
  setStageSize: (stageSize) => set({ stageSize }),
}));
