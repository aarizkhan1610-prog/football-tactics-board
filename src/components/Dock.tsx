import { useState } from "react";
import { useBoardStore } from "../store";
import { RosterPanel } from "./RosterPanel";
import { AnalysisPanel } from "./AnalysisPanel";
import { BookmarksPanel } from "./BookmarksPanel";

type DockTab = "analysis" | "squads" | "bookmarks";

const TABS: { id: DockTab; label: string }[] = [
  { id: "analysis", label: "Analysis" },
  { id: "squads", label: "Squads" },
  { id: "bookmarks", label: "Bookmarks" },
];

export function Dock() {
  const [active, setActive] = useState<DockTab>("analysis");
  const momentCount = useBoardStore((s) => s.keyMoments.length);
  const bookmarkCount = useBoardStore((s) => s.bookmarks.length);

  const badge = (tab: DockTab) => {
    if (tab === "analysis" && momentCount > 0) return momentCount;
    if (tab === "bookmarks" && bookmarkCount > 0) return bookmarkCount;
    return null;
  };

  return (
    <div className="dock">
      <div className="dock-tabs" role="tablist">
        {TABS.map((t) => {
          const count = badge(t.id);
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={active === t.id}
              className={`dock-tab ${active === t.id ? "active" : ""}`}
              onClick={() => setActive(t.id)}
            >
              {t.label}
              {count !== null && <span className="dock-tab-badge">{count}</span>}
            </button>
          );
        })}
      </div>
      <div className="dock-body">
        {active === "analysis" && <AnalysisPanel />}
        {active === "squads" && <RosterPanel />}
        {active === "bookmarks" && <BookmarksPanel />}
      </div>
    </div>
  );
}
