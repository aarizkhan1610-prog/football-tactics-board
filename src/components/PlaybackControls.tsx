interface Props {
  playing: boolean;
  onTogglePlay: () => void;
  onStepFrame: (delta: number) => void;
  speed: number;
  onSpeedChange: (speed: number) => void;
  hasVideo: boolean;
}

export function PlaybackControls({
  playing,
  onTogglePlay,
  onStepFrame,
  speed,
  onSpeedChange,
  hasVideo,
}: Props) {
  return (
    <div className="playback-controls">
      <button className="btn" disabled={!hasVideo} onClick={() => onStepFrame(-1 / 24)} title="Previous frame">
        ⏮
      </button>
      <button className="btn btn-primary" disabled={!hasVideo} onClick={onTogglePlay} title="Play/Pause">
        {playing ? "⏸" : "▶"}
      </button>
      <button className="btn" disabled={!hasVideo} onClick={() => onStepFrame(1 / 24)} title="Next frame">
        ⏭
      </button>
      <div className="playback-spacer" />
      <label className="playback-speed-label">
        Speed
        <select
          className="playback-speed"
          value={speed}
          disabled={!hasVideo}
          onChange={(e) => onSpeedChange(Number(e.target.value))}
        >
          {[0.25, 0.5, 1, 1.5, 2].map((r) => (
            <option key={r} value={r}>
              {r}x
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
