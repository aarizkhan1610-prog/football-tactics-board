import { useRef } from "react";
import { useBoardStore } from "../store";
import { CATEGORY_COLORS, formatTime } from "../categoryColors";

/**
 * Full-width scrubbable timeline under the video. Shows the playhead plus a
 * marker for every tagged key-moment (colored by category), every detected
 * event, and every replayed insight. Clicking anywhere on the track seeks;
 * clicking a marker seeks to that moment. This is the primary time-navigation
 * surface — it ties tagged moments and analysis output to the video time axis.
 */
export function EventTimeline() {
  const trackRef = useRef<HTMLDivElement>(null);
  const videoTime = useBoardStore((s) => s.videoTime);
  const videoDuration = useBoardStore((s) => s.videoDuration);
  const keyMoments = useBoardStore((s) => s.keyMoments);
  const insightMarkers = useBoardStore((s) => s.insightMarkers);
  const detectedEvents = useBoardStore((s) => s.detectedEvents);
  const requestSeek = useBoardStore((s) => s.requestSeek);

  const duration = videoDuration > 0 ? videoDuration : 0;
  const pct = (t: number) => (duration > 0 ? Math.min(100, Math.max(0, (t / duration) * 100)) : 0);

  const seekFromEvent = (clientX: number) => {
    const track = trackRef.current;
    if (!track || duration <= 0) return;
    const rect = track.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    requestSeek(frac * duration);
  };

  return (
    <div className="timeline">
      <div className="timeline-time">{formatTime(videoTime)}</div>
      <div
        className="timeline-track"
        ref={trackRef}
        onClick={(e) => seekFromEvent(e.clientX)}
        role="slider"
        aria-label="Video timeline"
        aria-valuemin={0}
        aria-valuemax={duration}
        aria-valuenow={videoTime}
        tabIndex={0}
      >
        <div className="timeline-progress" style={{ width: `${pct(videoTime)}%` }} />

        {detectedEvents.map((ev) => (
          <button
            key={ev.id}
            className="timeline-marker timeline-marker-detected"
            style={{ left: `${pct(ev.videoTime)}%` }}
            title={`${formatTime(ev.videoTime)} · Detected: ${ev.type}${ev.team ? ` (Team ${ev.team})` : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              requestSeek(ev.videoTime);
            }}
          />
        ))}

        {insightMarkers.map((m) => (
          <button
            key={m.id}
            className="timeline-marker timeline-marker-suggestion"
            style={{ left: `${pct(m.videoTime)}%` }}
            title={`${formatTime(m.videoTime)} · Insight: ${m.label}`}
            onClick={(e) => {
              e.stopPropagation();
              requestSeek(m.videoTime);
            }}
          />
        ))}

        {keyMoments.map((m) => (
          <button
            key={m.id}
            className="timeline-marker"
            style={{ left: `${pct(m.videoTime)}%`, background: CATEGORY_COLORS[m.category] }}
            title={`${formatTime(m.videoTime)} · ${m.category}${m.note ? ` — ${m.note}` : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              requestSeek(m.videoTime);
            }}
          />
        ))}

        <div className="timeline-playhead" style={{ left: `${pct(videoTime)}%` }} />
      </div>
      <div className="timeline-time">{formatTime(duration)}</div>
    </div>
  );
}
