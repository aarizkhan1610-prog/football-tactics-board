import { useBoardStore } from "../store";
import { MOMENT_CATEGORIES } from "../types";
import { CATEGORY_COLORS, formatTime } from "../categoryColors";
import { Heatmap } from "./Heatmap";
import { HEATMAP_COLS, HEATMAP_ROWS } from "../cv/constants";

function Sparkline({ data }: { data: [number, number][] }) {
  if (data.length < 2) return null;
  const counts = data.map((d) => d[1]);
  const max = Math.max(1, ...counts);
  const w = 260;
  const h = 40;
  const pts = data
    .map((d, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - (d[1] / max) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg className="sparkline" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" width="100%" height={h}>
      <polyline points={pts} fill="none" stroke="#22d3ee" strokeWidth="1.5" />
    </svg>
  );
}

export function AnalysisPanel() {
  const keyMoments = useBoardStore((s) => s.keyMoments);
  const addKeyMoment = useBoardStore((s) => s.addKeyMoment);
  const updateKeyMomentNote = useBoardStore((s) => s.updateKeyMomentNote);
  const removeKeyMoment = useBoardStore((s) => s.removeKeyMoment);
  const clearKeyMoments = useBoardStore((s) => s.clearKeyMoments);
  const requestSeek = useBoardStore((s) => s.requestSeek);

  const cvEnabled = useBoardStore((s) => s.cvEnabled);
  const cvStatus = useBoardStore((s) => s.cvStatus);
  const cvErrorMessage = useBoardStore((s) => s.cvErrorMessage);
  const setCvEnabled = useBoardStore((s) => s.setCvEnabled);
  const cvSuggestions = useBoardStore((s) => s.cvSuggestions);
  const dismissCvSuggestion = useBoardStore((s) => s.dismissCvSuggestion);
  const detectedEvents = useBoardStore((s) => s.detectedEvents);
  const matchAnalysis = useBoardStore((s) => s.matchAnalysis);

  const insightsTicks = useBoardStore((s) => s.insightsTicks);
  const insightsTeamAForwardSum = useBoardStore((s) => s.insightsTeamAForwardSum);
  const insightsTeamBForwardSum = useBoardStore((s) => s.insightsTeamBForwardSum);
  const insightsTeamACountSum = useBoardStore((s) => s.insightsTeamACountSum);
  const insightsTeamBCountSum = useBoardStore((s) => s.insightsTeamBCountSum);
  const insightsLiveTeamACount = useBoardStore((s) => s.insightsLiveTeamACount);
  const insightsLiveTeamBCount = useBoardStore((s) => s.insightsLiveTeamBCount);
  const insightsTeamAColor = useBoardStore((s) => s.insightsTeamAColor);
  const insightsTeamBColor = useBoardStore((s) => s.insightsTeamBColor);
  const insightsHeatmap = useBoardStore((s) => s.insightsHeatmap);
  const resetInsights = useBoardStore((s) => s.resetInsights);

  const acceptSuggestion = (id: string, videoTime: number) => {
    requestSeek(videoTime);
    dismissCvSuggestion(id);
  };

  const avgAX = insightsTeamACountSum > 0 ? insightsTeamAForwardSum / insightsTeamACountSum : null;
  const avgBX = insightsTeamBCountSum > 0 ? insightsTeamBForwardSum / insightsTeamBCountSum : null;
  const secondsAnalyzed = Math.round((insightsTicks * 700) / 1000);

  const sorted = [...keyMoments].sort((a, b) => a.videoTime - b.videoTime);

  const counts = MOMENT_CATEGORIES.map((category) => ({
    category,
    count: keyMoments.filter((m) => m.category === category).length,
  }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count);

  return (
    <div className="analysis-panel">
      <h2 className="panel-title">Match Analysis</h2>

      {matchAnalysis && (
        <div className="footage-box">
          <h3 className="panel-subtitle" style={{ marginTop: 0 }}>From footage (CV model)</h3>
          <div className="footage-stats">
            <div className="footage-stat">
              <span className="footage-stat-value">{matchAnalysis.avgPlayers}</span>
              <span className="footage-stat-label">avg players/frame</span>
            </div>
            <div className="footage-stat">
              <span className="footage-stat-value">{matchAnalysis.framesAnalyzed}</span>
              <span className="footage-stat-label">frames analyzed</span>
            </div>
          </div>
          <div className="footage-counts">
            {Object.entries(matchAnalysis.detectionCounts).map(([cls, n]) => (
              <span key={cls} className="footage-count-chip">
                {cls} <strong>{n}</strong>
              </span>
            ))}
          </div>
          {matchAnalysis.heatmap.length > 0 && (
            <>
              <Heatmap grid={matchAnalysis.heatmap} cols={HEATMAP_COLS} rows={HEATMAP_ROWS} />
              <p className="cv-caveat">Where play was concentrated on screen (not pitch-calibrated).</p>
            </>
          )}
          {matchAnalysis.teamA && matchAnalysis.teamB && (
            <>
              <p className="footage-sub">Team split (kit clustering)</p>
              <div className="team-split">
                {[matchAnalysis.teamA, matchAnalysis.teamB].map((team, i) => (
                  <div key={i} className="team-split-col">
                    <div className="team-split-head">
                      <span className="moment-tag-dot" style={{ background: team.color }} />
                      <span className="team-split-label">{team.label}</span>
                      <span className="team-split-pct">{team.presencePct}%</span>
                    </div>
                    <Heatmap grid={team.heatmap} cols={HEATMAP_COLS} rows={HEATMAP_ROWS} />
                  </div>
                ))}
              </div>
              <p className="cv-caveat">
                Share of on-screen player detections per team (kit-based clustering) — on-screen
                presence, not ball possession.
              </p>
            </>
          )}
          {matchAnalysis.activity.length > 1 && (
            <>
              <p className="footage-sub">Players on screen over time</p>
              <Sparkline data={matchAnalysis.activity} />
            </>
          )}
        </div>
      )}

      <div className="cv-toggle-row">
        <label className="stroke-label">
          <input type="checkbox" checked={cvEnabled} onChange={(e) => setCvEnabled(e.target.checked)} />
          Player detection & tracking
        </label>
        <span className="cv-status">
          {cvEnabled &&
            (cvStatus === "loading" ? "loading model…" : cvStatus === "error" ? "error" : cvStatus === "ready" ? "running" : "")}
        </span>
      </div>

      {cvEnabled && cvStatus === "error" && cvErrorMessage && <p className="data-source-error">{cvErrorMessage}</p>}

      {cvEnabled && cvStatus === "ready" && (
        <div className="live-tracking-box">
          <div className="live-cluster">
            <span className="moment-tag-dot" style={{ background: insightsTeamAColor ?? "#666" }} />
            Cluster A: {insightsLiveTeamACount}
          </div>
          <div className="live-cluster">
            <span className="moment-tag-dot" style={{ background: insightsTeamBColor ?? "#666" }} />
            Cluster B: {insightsLiveTeamBCount}
          </div>
        </div>
      )}

      {insightsTicks > 0 && (
        <>
          <h3 className="panel-subtitle">Session insights</h3>
          <div className="takeaways-box">
            {avgAX !== null && avgBX !== null && (
              <p className="takeaway-headline">
                {avgAX >= avgBX
                  ? `Cluster A occupied the right side of frame more often (${(avgAX * 100).toFixed(0)}% vs ${(avgBX * 100).toFixed(0)}%).`
                  : `Cluster B occupied the right side of frame more often (${(avgBX * 100).toFixed(0)}% vs ${(avgAX * 100).toFixed(0)}%).`}
              </p>
            )}
            <p className="cv-caveat">
              Based on on-screen position over {secondsAnalyzed}s analyzed — not calibrated pitch coordinates. Camera
              angle, zoom, and panning aren't accounted for.
            </p>
            <Heatmap grid={insightsHeatmap} cols={HEATMAP_COLS} rows={HEATMAP_ROWS} />
            <p className="cv-caveat">Detected-player screen density accumulated across the session.</p>
            <button className="btn btn-link" onClick={resetInsights}>
              Reset session insights
            </button>
          </div>
        </>
      )}

      {cvSuggestions.length > 0 && (
        <>
          <p className="analysis-hint">Suggested moments (from player clustering):</p>
          <ul className="suggestions-list">
            {cvSuggestions.map((s) => (
              <li key={s.id} className="suggestion-row">
                <span className="suggestion-time">{formatTime(s.videoTime)}</span>
                <span className="suggestion-label">{s.label}</span>
                <button className="btn" onClick={() => acceptSuggestion(s.id, s.videoTime)}>
                  Review
                </button>
                <button className="moment-delete" title="Dismiss" onClick={() => dismissCvSuggestion(s.id)}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {detectedEvents.length > 0 && (
        <>
          <h3 className="panel-subtitle">Auto-detected events ({detectedEvents.length})</h3>
          <ul className="moment-list">
            {detectedEvents.map((ev) => (
              <li key={ev.id} className="moment-row">
                <div className="moment-row-header">
                  <button className="moment-time" onClick={() => requestSeek(ev.videoTime)}>
                    {formatTime(ev.videoTime)}
                  </button>
                  <span className="moment-category">
                    <span className="moment-tag-dot" style={{ background: "#14b8a6" }} />
                    {ev.type}
                    {ev.team ? ` · Team ${ev.team}` : ""}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="analysis-hint">Tag a moment at the current video time:</p>
      <div className="moment-tag-grid">
        {MOMENT_CATEGORIES.map((category) => (
          <button
            key={category}
            className="moment-tag-btn"
            style={{ borderColor: CATEGORY_COLORS[category] }}
            onClick={() => addKeyMoment(category)}
          >
            <span className="moment-tag-dot" style={{ background: CATEGORY_COLORS[category] }} />
            {category}
          </button>
        ))}
      </div>

      {keyMoments.length === 0 ? (
        <p className="analysis-empty">No moments tagged yet. Play the footage and tag moments as they happen.</p>
      ) : (
        <>
          <h3 className="panel-subtitle">Logged moments ({keyMoments.length})</h3>
          <ul className="moment-list">
            {sorted.map((m) => (
              <li key={m.id} className="moment-row">
                <div className="moment-row-header">
                  <button className="moment-time" onClick={() => requestSeek(m.videoTime)}>
                    {formatTime(m.videoTime)}
                  </button>
                  <span className="moment-category" style={{ color: CATEGORY_COLORS[m.category] }}>
                    <span className="moment-tag-dot" style={{ background: CATEGORY_COLORS[m.category] }} />
                    {m.category}
                  </span>
                  <button className="moment-delete" title="Delete" onClick={() => removeKeyMoment(m.id)}>
                    ✕
                  </button>
                </div>
                <input
                  className="moment-note-input"
                  type="text"
                  placeholder="Add a note…"
                  value={m.note}
                  onChange={(e) => updateKeyMomentNote(m.id, e.target.value)}
                />
              </li>
            ))}
          </ul>

          <h3 className="panel-subtitle">Key takeaways</h3>
          <div className="takeaways-box">
            <p className="takeaway-headline">
              {counts.length > 0
                ? `Most frequent: ${counts[0].category} (${counts[0].count}×)`
                : "Not enough data yet."}
            </p>
            <ul className="takeaway-counts">
              {counts.map((c) => (
                <li key={c.category}>
                  <span className="moment-tag-dot" style={{ background: CATEGORY_COLORS[c.category] }} />
                  {c.category}
                  <span className="takeaway-count">{c.count}</span>
                </li>
              ))}
            </ul>
          </div>

          <button className="btn btn-link" onClick={clearKeyMoments}>
            Clear all moments
          </button>
        </>
      )}
    </div>
  );
}
