import { create } from "zustand";
import type { Bookmark, DetectedEvent, InsightMarker, KeyMoment, MatchAnalysis, MomentCategory, Shape, Team, Tool, TracksDoc } from "./types";
import { TEAMS as SAMPLE_TEAMS } from "./data/sampleData";
import { fetchLiveTeams } from "./api/buildTeamData";

const BOOKMARKS_KEY = "ftb.bookmarks";
const LIVE_TEAMS_KEY = "ftb.liveTeams";
const KEY_MOMENTS_KEY = "ftb.keyMoments";
const DISMISSED_INSIGHTS_KEY = "ftb.dismissedInsights";

// Moments and bookmarks are timestamps into one specific match, so they are
// stored per video id. Footage opened from disk or a URL has no id and shares
// this bucket.
const LOCAL_SCOPE = "local";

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

function loadScoped<T>(key: string, scope: string): T[] {
  return loadJSON<Record<string, T[]>>(key, {})[scope] ?? [];
}

function persistScoped<T>(key: string, scope: string, value: T[]) {
  persistJSON(key, { ...loadJSON<Record<string, T[]>>(key, {}), [scope]: value });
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

  detectedEvents: DetectedEvent[];
  setDetectedEvents: (events: DetectedEvent[]) => void;
  clearDetectedEvents: () => void;

  matchAnalysis: MatchAnalysis | null;
  setMatchAnalysis: (analysis: MatchAnalysis | null) => void;

  // Per-frame tracks (pitch coords) for the animated radar, loaded with a match.
  tracks: TracksDoc | null;
  setTracks: (tracks: TracksDoc | null) => void;

  // Id of the stored match currently open (for exports); null for local files.
  currentVideoId: string | null;
  setCurrentVideoId: (id: string | null) => void;

  // Pre-computed insights from the offline analysis, replayed against the
  // playhead by the insight strip. Set when a match's analysis loads.
  insightMarkers: InsightMarker[];
  setInsightMarkers: (markers: InsightMarker[]) => void;
  dismissInsightMarker: (id: string) => void;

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
  bookmarks: loadScoped<Bookmark>(BOOKMARKS_KEY, LOCAL_SCOPE),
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

  keyMoments: loadScoped<KeyMoment>(KEY_MOMENTS_KEY, LOCAL_SCOPE),

  addKeyMoment: (category) => {
    const moment: KeyMoment = {
      id: crypto.randomUUID(),
      category,
      videoTime: get().videoTime,
      note: "",
    };
    const next = [...get().keyMoments, moment];
    persistScoped(KEY_MOMENTS_KEY, get().currentVideoId ?? LOCAL_SCOPE, next);
    set({ keyMoments: next });
  },

  updateKeyMomentNote: (id, note) => {
    const next = get().keyMoments.map((m) => (m.id === id ? { ...m, note } : m));
    persistScoped(KEY_MOMENTS_KEY, get().currentVideoId ?? LOCAL_SCOPE, next);
    set({ keyMoments: next });
  },

  removeKeyMoment: (id) => {
    const next = get().keyMoments.filter((m) => m.id !== id);
    persistScoped(KEY_MOMENTS_KEY, get().currentVideoId ?? LOCAL_SCOPE, next);
    set({ keyMoments: next });
  },

  clearKeyMoments: () => {
    persistScoped(KEY_MOMENTS_KEY, get().currentVideoId ?? LOCAL_SCOPE, []);
    set({ keyMoments: [] });
  },

  detectedEvents: [],
  setDetectedEvents: (detectedEvents) => set({ detectedEvents }),
  clearDetectedEvents: () => set({ detectedEvents: [] }),

  matchAnalysis: null,
  setMatchAnalysis: (matchAnalysis) => set({ matchAnalysis }),

  tracks: null,
  setTracks: (tracks) => set({ tracks }),

  currentVideoId: null,
  setCurrentVideoId: (currentVideoId) => {
    const scope = currentVideoId ?? LOCAL_SCOPE;
    set({
      currentVideoId,
      keyMoments: loadScoped<KeyMoment>(KEY_MOMENTS_KEY, scope),
      bookmarks: loadScoped<Bookmark>(BOOKMARKS_KEY, scope),
    });
  },

  insightMarkers: [],

  // A dismissal is the coach saying "this one isn't worth my attention", so it
  // has to outlive the page. Marker ids are derived deterministically from the
  // analysis, so they still match after a reload.
  setInsightMarkers: (markers) => {
    const dismissed = new Set(
      loadScoped<string>(DISMISSED_INSIGHTS_KEY, get().currentVideoId ?? LOCAL_SCOPE)
    );
    set({ insightMarkers: markers.filter((m) => !dismissed.has(m.id)) });
  },

  dismissInsightMarker: (id) => {
    const scope = get().currentVideoId ?? LOCAL_SCOPE;
    persistScoped(DISMISSED_INSIGHTS_KEY, scope, [
      ...loadScoped<string>(DISMISSED_INSIGHTS_KEY, scope),
      id,
    ]);
    set((s) => ({ insightMarkers: s.insightMarkers.filter((m) => m.id !== id) }));
  },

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
    persistScoped(BOOKMARKS_KEY, get().currentVideoId ?? LOCAL_SCOPE, next);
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
    persistScoped(BOOKMARKS_KEY, get().currentVideoId ?? LOCAL_SCOPE, next);
    set({ bookmarks: next });
  },

  setVideoTime: (videoTime) => set({ videoTime }),
  setVideoDuration: (videoDuration) => set({ videoDuration }),
  requestSeek: (time) => set({ seekTarget: time }),
  clearSeekRequest: () => set({ seekTarget: null }),
  setStageSize: (stageSize) => set({ stageSize }),
}));
