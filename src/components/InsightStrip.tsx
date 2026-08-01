import { useBoardStore } from "../store";
import { formatTime } from "../categoryColors";

// How long an insight stays surfaced around its moment as the video plays:
// appears shortly before the playhead reaches it and lingers a few seconds after.
const ACTIVE_AHEAD_S = 2;
const ACTIVE_BEHIND_S = 5;
const MAX_VISIBLE = 3;

const KIND_COLOR: Record<string, string> = {
  event: "#14b8a6", // backend-detected tactical event
  surge: "#f59e0b", // activity surge (busy phase)
};

/**
 * Live "copilot" insight surface — under the video, above the timeline, in the
 * coach's eyeline. Replays pre-computed insights from the offline analysis
 * synced to the playhead: each surfaces as playback reaches its moment. No
 * in-browser inference.
 */
export function InsightStrip() {
  const matchAnalysis = useBoardStore((s) => s.matchAnalysis);
  const markers = useBoardStore((s) => s.insightMarkers);
  const videoTime = useBoardStore((s) => s.videoTime);
  const dismiss = useBoardStore((s) => s.dismissInsightMarker);
  const requestSeek = useBoardStore((s) => s.requestSeek);

  // Only present once a stored match's analysis is loaded.
  if (!matchAnalysis) return null;

  const active = markers
    .filter((m) => m.videoTime >= videoTime - ACTIVE_BEHIND_S && m.videoTime <= videoTime + ACTIVE_AHEAD_S)
    .sort((a, b) => Math.abs(a.videoTime - videoTime) - Math.abs(b.videoTime - videoTime))
    .slice(0, MAX_VISIBLE);

  return (
    <div className="insight-strip">
      <span className="insight-strip-label">
        <span className="insight-dot live" />
        Live insights
      </span>
      {active.length === 0 ? (
        <span className="insight-idle">
          {markers.length > 0
            ? `Nothing flagged near this moment — ${markers.length} across the match.`
            : "No notable moments detected in this match."}
        </span>
      ) : (
        <div className="insight-cards">
          {active.map((m) => (
            <div key={m.id} className="insight-card">
              <span className="moment-tag-dot" style={{ background: KIND_COLOR[m.kind] ?? "#22d3ee" }} />
              <button
                className="insight-time"
                onClick={() => requestSeek(m.videoTime)}
                title="Jump to this moment"
              >
                {formatTime(m.videoTime)}
              </button>
              <span className="insight-text">{m.label}</span>
              <button className="insight-dismiss" onClick={() => dismiss(m.id)} title="Dismiss">
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
