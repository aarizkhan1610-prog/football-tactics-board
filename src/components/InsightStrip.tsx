import { useBoardStore } from "../store";
import { formatTime } from "../categoryColors";

/**
 * Live "copilot" insight surface — sits directly under the video, above the
 * timeline, in the coach's eyeline. Shows the most recent auto-detected signals
 * as compact, dismissable cards. Only visible while CV analysis is running.
 */
export function InsightStrip() {
  const cvEnabled = useBoardStore((s) => s.cvEnabled);
  const cvStatus = useBoardStore((s) => s.cvStatus);
  const suggestions = useBoardStore((s) => s.cvSuggestions);
  const dismiss = useBoardStore((s) => s.dismissCvSuggestion);
  const requestSeek = useBoardStore((s) => s.requestSeek);

  if (!cvEnabled) return null;

  // Newest first; keep the strip focused on the few most recent moments.
  const recent = [...suggestions].slice(-3).reverse();

  return (
    <div className="insight-strip">
      <span className="insight-strip-label">
        <span className={`insight-dot ${cvStatus === "ready" ? "live" : ""}`} />
        Live insights
      </span>
      {recent.length === 0 ? (
        <span className="insight-idle">
          {cvStatus === "loading"
            ? "Warming up the model…"
            : cvStatus === "error"
              ? "Analysis unavailable"
              : "Watching the game — nothing notable yet."}
        </span>
      ) : (
        <div className="insight-cards">
          {recent.map((s) => (
            <div key={s.id} className="insight-card">
              <button
                className="insight-time"
                onClick={() => requestSeek(s.videoTime)}
                title="Jump to this moment"
              >
                {formatTime(s.videoTime)}
              </button>
              <span className="insight-text">{s.label}</span>
              <button className="insight-dismiss" onClick={() => dismiss(s.id)} title="Dismiss">
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
