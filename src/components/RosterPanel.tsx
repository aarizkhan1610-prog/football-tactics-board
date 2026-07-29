import { useBoardStore } from "../store";
import type { Player, PlayerMarkerShape, TeamSide } from "../types";

const POSITION_ORDER = ["GK", "DF", "MF", "FW"];

function defaultMarkerPosition(team: TeamSide, position: string, index: number, width: number, height: number) {
  const rowIndex = POSITION_ORDER.indexOf(position);
  const rows = POSITION_ORDER.length;
  const rowFrac = (rowIndex + 1) / (rows + 1);
  const y = team === "home" ? height * (0.5 + rowFrac * 0.45) : height * (0.5 - rowFrac * 0.45);
  const spread = width * 0.7;
  const x = width * 0.15 + spread * (((index % 4) + 0.5) / 4);
  return { x, y };
}

export function RosterPanel() {
  const stageSize = useBoardStore((s) => s.stageSize);
  const addShape = useBoardStore((s) => s.addShape);
  const teams = useBoardStore((s) => s.teams);
  const dataSource = useBoardStore((s) => s.dataSource);
  const liveDataMeta = useBoardStore((s) => s.liveDataMeta);
  const isLoadingLiveData = useBoardStore((s) => s.isLoadingLiveData);
  const liveDataError = useBoardStore((s) => s.liveDataError);
  const loadLiveData = useBoardStore((s) => s.loadLiveData);
  const resetToSampleData = useBoardStore((s) => s.resetToSampleData);

  const addToBoard = (team: TeamSide, player: Player, index: number, color: string) => {
    const { x, y } = defaultMarkerPosition(team, player.position, index, stageSize.width, stageSize.height);
    const shape: PlayerMarkerShape = {
      id: crypto.randomUUID(),
      type: "player",
      x,
      y,
      playerId: player.id,
      team,
      label: String(player.number),
      color,
      strokeWidth: 2,
    };
    addShape(shape);
  };

  return (
    <div className="roster-panel">
      <h2 className="panel-title">Squads</h2>

      <div className="data-source-box">
        {dataSource === "live" ? (
          <>
            <p className="data-source-label">
              Live: Arsenal vs Man Utd
              <br />
              <span className="data-source-meta">loaded {new Date(liveDataMeta?.loadedAt ?? "").toLocaleString()}</span>
            </p>
            <button className="btn btn-link" onClick={resetToSampleData}>
              Use sample squads instead
            </button>
          </>
        ) : (
          <>
            <p className="data-source-label">Sample squads (fictional players)</p>
            <button className="btn btn-primary" disabled={isLoadingLiveData} onClick={() => loadLiveData()}>
              {isLoadingLiveData ? "Loading…" : "Load real squads (Arsenal vs Man Utd)"}
            </button>
          </>
        )}
        {liveDataError && <p className="data-source-error">{liveDataError}</p>}
      </div>

      {teams.map((team) => (
        <div key={team.id} className="roster-team">
          <div className="roster-team-header" style={{ borderColor: team.color }}>
            <span className="roster-team-dot" style={{ background: team.color }} />
            {team.name}
          </div>
          <ul className="roster-list">
            {team.players.map((player, i) => (
              <li key={player.id} className="roster-row">
                <div className="roster-row-main">
                  <span className="roster-number">{player.number}</span>
                  <span className="roster-name">{player.name}</span>
                  <span className="roster-position">{player.position}</span>
                </div>
                <button
                  className="roster-add-btn"
                  title="Place on tactics board"
                  onClick={() => addToBoard(team.id, player, i, team.color)}
                >
                  +
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
