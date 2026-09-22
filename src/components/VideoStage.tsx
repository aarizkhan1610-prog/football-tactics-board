import { useEffect, useRef, useState } from "react";
import { useBoardStore } from "../store";
import { VideoLoader } from "./VideoLoader";
import { PlaybackControls } from "./PlaybackControls";
import { DrawingLayer } from "./DrawingLayer";
import { InsightStrip } from "./InsightStrip";
import { Toolbar } from "./Toolbar";
import { EventTimeline } from "./EventTimeline";
import { updateLibraryVideoDuration, getAnalysis, getTracks } from "../api/videoLibrary";
import { deriveInsightMarkers } from "../insights";
import type { DetectedEvent, MatchAnalysis } from "../types";

export function VideoStage() {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [libraryId, setLibraryId] = useState<string | null>(null);
  const [loaderDismissed, setLoaderDismissed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [size, setSize] = useState({ width: 0, height: 0 });

  const setVideoTime = useBoardStore((s) => s.setVideoTime);
  const setVideoDuration = useBoardStore((s) => s.setVideoDuration);
  const seekTarget = useBoardStore((s) => s.seekTarget);
  const clearSeekRequest = useBoardStore((s) => s.clearSeekRequest);
  const setStageSize = useBoardStore((s) => s.setStageSize);
  const drawingMode = useBoardStore((s) => s.drawingMode);
  const setDrawingMode = useBoardStore((s) => s.setDrawingMode);
  const setDetectedEvents = useBoardStore((s) => s.setDetectedEvents);
  const clearDetectedEvents = useBoardStore((s) => s.clearDetectedEvents);
  const setMatchAnalysis = useBoardStore((s) => s.setMatchAnalysis);
  const setInsightMarkers = useBoardStore((s) => s.setInsightMarkers);
  const setCurrentVideoId = useBoardStore((s) => s.setCurrentVideoId);
  const setTracks = useBoardStore((s) => s.setTracks);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        const next = { width: entry.contentRect.width, height: entry.contentRect.height };
        setSize(next);
        setStageSize(next);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [setStageSize]);

  useEffect(() => {
    setCurrentVideoId(libraryId);
  }, [libraryId, setCurrentVideoId]);

  useEffect(() => {
    if (seekTarget === null) return;
    const video = videoRef.current;
    if (video) video.currentTime = seekTarget;
    clearSeekRequest();
  }, [seekTarget, clearSeekRequest]);

  // When a stored match is opened, load its completed offline analysis: detected
  // events + aggregates for the panel, and derived insight markers replayed by
  // the insight strip. Replaces the old in-browser (coco-ssd) live analysis.
  useEffect(() => {
    const clear = () => {
      clearDetectedEvents();
      setMatchAnalysis(null);
      setInsightMarkers([]);
      setTracks(null);
    };
    if (!libraryId) {
      clear();
      return;
    }
    let cancelled = false;
    getAnalysis(libraryId)
      .then((a) => {
        if (cancelled) return;
        const inner = a.status === "done" ? a.summary?.summary : undefined;
        if (!inner) {
          clear();
          return;
        }
        const events: DetectedEvent[] = (inner.events ?? []).map((e, i) => ({
          id: `det-${i}`,
          videoTime: e.t,
          type: e.type,
          team: e.team ?? null,
        }));
        const teamsMeta = a.summary?.teams;
        const heatA = inner.heatmap_a ?? [];
        const heatB = inner.heatmap_b ?? [];
        const hasTeamSplit = heatA.length > 0 || heatB.length > 0;
        const pitchHeatmap = inner.pitch_calibrated ? inner.pitch_heatmap ?? null : null;
        const ma: MatchAnalysis = {
          framesAnalyzed: inner.frames_analyzed ?? 0,
          avgPlayers: inner.avg_players ?? 0,
          detectionCounts: inner.detection_counts ?? {},
          heatmap: inner.heatmap ?? [],
          activity: inner.activity ?? [],
          modelsReady: a.summary?.models_ready ?? false,
          teamA: hasTeamSplit
            ? {
                color: teamsMeta?.A.color ?? "#3b82f6",
                label: teamsMeta?.A.label ?? "Team A",
                presencePct: inner.possession_pct?.A ?? 0,
                heatmap: heatA,
              }
            : null,
          teamB: hasTeamSplit
            ? {
                color: teamsMeta?.B.color ?? "#ef4444",
                label: teamsMeta?.B.label ?? "Team B",
                presencePct: inner.possession_pct?.B ?? 0,
                heatmap: heatB,
              }
            : null,
          pitchHeatmap,
          calibratedFrac: inner.calibrated_frac ?? 0,
        };
        setDetectedEvents(events);
        setMatchAnalysis(ma);
        setInsightMarkers(deriveInsightMarkers(ma, events));
        if (a.summary?.tracks_path) {
          getTracks(libraryId)
            .then((t) => !cancelled && setTracks(t))
            .catch(() => !cancelled && setTracks(null));
        } else {
          setTracks(null);
        }
      })
      .catch(() => {
        if (!cancelled) clear();
      });
    return () => {
      cancelled = true;
    };
  }, [libraryId, setDetectedEvents, clearDetectedEvents, setMatchAnalysis, setInsightMarkers, setTracks]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed;
  }, [speed, videoSrc]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play();
      setPlaying(true);
    } else {
      video.pause();
      setPlaying(false);
    }
  };

  const stepFrame = (delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    setPlaying(false);
    video.currentTime = Math.min(Math.max(video.currentTime + delta, 0), video.duration || 0);
  };

  return (
    <div className="video-stage-wrapper">
      <div className="video-stage" ref={containerRef}>
        {videoSrc ? (
          <video
            ref={videoRef}
            src={videoSrc}
            crossOrigin="anonymous"
            className="video-el"
            onTimeUpdate={(e) => setVideoTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => {
              const duration = e.currentTarget.duration;
              setVideoDuration(duration);
              if (libraryId) updateLibraryVideoDuration(libraryId, duration);
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
          />
        ) : (
          <div className="pitch-placeholder" />
        )}
        {size.width > 0 && (
          <DrawingLayer width={size.width} height={size.height} interactive={drawingMode} />
        )}

        <div className="stage-topbar">
          <button
            className={`stage-tool-toggle ${drawingMode ? "active" : ""}`}
            onClick={() => setDrawingMode(!drawingMode)}
            title={drawingMode ? "Exit drawing mode" : "Draw on the video"}
          >
            {drawingMode ? "✓ Drawing" : "✎ Draw"}
          </button>
          {videoSrc && (
            <button
              className="stage-change-video"
              onClick={() => {
                setVideoSrc(null);
                setLibraryId(null);
                setLoaderDismissed(false);
                setDrawingMode(false);
              }}
              title="Load a different video"
            >
              Change video
            </button>
          )}
        </div>

        {drawingMode && (
          <div className="stage-toolbar-float">
            <Toolbar />
          </div>
        )}

        {!videoSrc && !loaderDismissed && (
          <VideoLoader
            onLoad={(src, id) => {
              setVideoSrc(src);
              setLibraryId(id ?? null);
            }}
            onSkip={() => setLoaderDismissed(true)}
          />
        )}
      </div>

      <InsightStrip />

      <EventTimeline />

      <PlaybackControls
        playing={playing}
        onTogglePlay={togglePlay}
        onStepFrame={stepFrame}
        speed={speed}
        onSpeedChange={setSpeed}
        hasVideo={!!videoSrc}
      />
    </div>
  );
}
