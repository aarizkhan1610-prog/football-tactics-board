import { useState } from "react";
import { useBoardStore } from "../store";

function formatTime(t: number) {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60)
    .toString()
    .padStart(2, "0");
  return `${m}:${s}`;
}

export function BookmarksPanel() {
  const bookmarks = useBoardStore((s) => s.bookmarks);
  const addBookmark = useBoardStore((s) => s.addBookmark);
  const restoreBookmark = useBoardStore((s) => s.restoreBookmark);
  const deleteBookmark = useBoardStore((s) => s.deleteBookmark);
  const shapes = useBoardStore((s) => s.shapes);
  const [label, setLabel] = useState("");

  const handleSave = () => {
    const name = label.trim() || `Moment ${bookmarks.length + 1}`;
    addBookmark(name);
    setLabel("");
  };

  return (
    <div className="bookmarks-panel">
      <h2 className="panel-title">Tactical moments</h2>
      <div className="bookmark-form">
        <input
          type="text"
          placeholder="Name this moment…"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleSave()}
        />
        <button className="btn btn-primary" onClick={handleSave} disabled={shapes.length === 0}>
          Save moment
        </button>
      </div>
      {bookmarks.length === 0 ? (
        <p className="bookmarks-empty">Draw some tactics, then save a moment to bookmark this point in the match.</p>
      ) : (
        <ul className="bookmarks-list">
          {bookmarks.map((b) => (
            <li key={b.id} className="bookmark-row">
              <button className="bookmark-row-main" onClick={() => restoreBookmark(b.id)}>
                <span className="bookmark-label">{b.label}</span>
                <span className="bookmark-time">{formatTime(b.videoTime)}</span>
              </button>
              <button className="bookmark-delete" title="Delete" onClick={() => deleteBookmark(b.id)}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
