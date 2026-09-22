import { useMemo, useState } from "react";
import { useBoardStore } from "../store";
import { MOMENT_CATEGORIES } from "../types";
import { CATEGORY_COLORS, formatTime } from "../categoryColors";
import { Heatmap } from "./Heatmap";
import { Radar } from "./Radar";
import { derivePhysical } from "../metrics";
import { exportHighlights } from "../api/videoLibrary";
import { HEATMAP_COLS, HEATMAP_ROWS } from "../cv/constants";

function Sparkline({ data }: { data: [number, number][] }) {
  if (data.length < 2) return null;
  const counts = data.map((d) => d[1]);
  const max = Math.max(1, ...counts);
  const w = 260;
  const h = 40;
  // Plotted against video time, not sample index: the series skips replays and
  // close-ups, so evenly spacing the samples would stretch play over the gaps.
  const t0 = data[0][0];
  const span = data[data.length - 1][0] - t0 || 1;
  const pts = data
    .map((d) => {
      const x = ((d[0] - t0) / span) * w;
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

  const detectedEvents = useBoardStore((s) => s.detectedEvents);
  const matchAnalysis = useBoardStore((s) => s.matchAnalysis);
  const tracks = useBoardStore((s) => s.tracks);
  const currentVideoId = useBoardStore((s) => s.currentVideoId);
  const physical = useMemo(() => (tracks ? derivePhysical(tracks) : null), [tracks]);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const clipMoments = [
    ...detectedEvents.map((e) => ({ t: e.videoTime })),
    ...keyMoments.map((m) => ({ t: m.videoTime })),
  ];

  const handleExport = async () => {
    if (!currentVideoId || clipMoments.length === 0) return;
    setExporting(true);
    setExportError(null);
    try {
      const blob = await exportHighlights(currentVideoId, clipMoments);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "highlights.mp4";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExporting(false);
    }
  };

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
          <Radar />
          {physical && physical.trackCount > 0 && (
            <>
              <p className="footage-sub">Physical (estimated)</p>
              <div className="footage-stats">
                <div className="footage-stat">
                  <span className="footage-stat-value">{(physical.totalDistanceM / 1000).toFixed(1)}<span className="unit"> km</span></span>
                  <span className="footage-stat-label">distance tracked</span>
                </div>
                <div className="footage-stat">
                  <span className="footage-stat-value">{Math.round(physical.peakSpeedKmh)}<span className="unit"> km/h</span></span>
                  <span className="footage-stat-label">peak speed</span>
                </div>
              </div>
              <table className="metric-table">
                <thead>
                  <tr><th>Track</th><th>Dist</th><th>Top</th><th>Time</th></tr>
                </thead>
                <tbody>
                  {physical.perTrack.slice(0, 5).map((tk) => (
                    <tr key={tk.id}>
                      <td>
                        <span className="moment-tag-dot" style={{ background: tk.team === "A" ? matchAnalysis.teamA?.color ?? "#3b82f6" : matchAnalysis.teamB?.color ?? "#ef4444" }} />
                        #{tk.id}
                      </td>
                      <td>{Math.round(tk.distanceM)} m</td>
                      <td>{Math.round(tk.topSpeedKmh)} km/h</td>
                      <td>{Math.round(tk.seconds)} s</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="cv-caveat">
                Indicative — fragmented by tracking id churn and calibration noise; teleport-like jumps excluded.
              </p>
            </>
          )}
          <div className="footage-stats">
            <div className="footage-stat">
              <span className="footage-stat-value">{matchAnalysis.avgPlayers}</span>
              <span className="footage-stat-label">avg players in play</span>
            </div>
            <div className="footage-stat">
              <span className="footage-stat-value">
                {Math.round(matchAnalysis.calibratedFrac * matchAnalysis.framesAnalyzed)}
              </span>
              <span className="footage-stat-label">
                frames of play (of {matchAnalysis.framesAnalyzed} sampled)
              </span>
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
              <p className="cv-caveat">Where play was concentrated on screen (not pitch-calibrated).
                Replays, close-ups and crowd shots are excluded from every figure here.</p>
            </>
          )}
          {matchAnalysis.pitchHeatmap && (
            <>
              <p className="footage-sub">Pitch position (calibrated)</p>
              <Heatmap grid={matchAnalysis.pitchHeatmap} cols={HEATMAP_COLS} rows={HEATMAP_ROWS} pitch />
              <p className="cv-caveat">
                Player density in real pitch coordinates via field-line homography — the
                {" "}{Math.round(matchAnalysis.calibratedFrac * 100)}% of sampled frames that are live play.
              </p>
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
              <p className="footage-sub">Players on screen during play</p>
              <Sparkline data={matchAnalysis.activity} />
            </>
          )}
        </div>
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

      {currentVideoId && clipMoments.length > 0 && (
        <div className="export-row">
          <button className="btn export-btn" disabled={exporting} onClick={handleExport}>
            {exporting ? "Building reel…" : `⬇ Export highlights (${clipMoments.length})`}
          </button>
          <span className="export-hint">A clip around each detected event and tagged moment, stitched into one video.</span>
          {exportError && <span className="data-source-error">{exportError}</span>}
        </div>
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
