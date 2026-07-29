import type { Player, Team, TeamSide } from "../types";
import { getSquad } from "./apiFootball";

export const LIVE_TEAM_CONFIG: Record<TeamSide, { id: number; name: string; color: string }> = {
  home: { id: 42, name: "Arsenal", color: "#ef0107" },
  away: { id: 33, name: "Manchester United", color: "#da020e" },
};

function mapPosition(pos: string | null | undefined): string {
  switch (pos) {
    case "Goalkeeper":
      return "GK";
    case "Defender":
      return "DF";
    case "Midfielder":
      return "MF";
    case "Attacker":
      return "FW";
    default:
      return "MF";
  }
}

export async function fetchLiveTeam(side: TeamSide): Promise<Team> {
  const cfg = LIVE_TEAM_CONFIG[side];
  const squad = await getSquad(cfg.id);

  const players: Player[] = squad
    .map((sp) => ({
      id: String(sp.id),
      name: sp.name,
      number: sp.number ?? 0,
      position: mapPosition(sp.position),
    }))
    .sort((a, b) => (a.number || 99) - (b.number || 99));

  return { id: side, name: cfg.name, color: cfg.color, players };
}

export async function fetchLiveTeams(): Promise<{ home: Team; away: Team; loadedAt: string }> {
  const [home, away] = await Promise.all([fetchLiveTeam("home"), fetchLiveTeam("away")]);
  return { home, away, loadedAt: new Date().toISOString() };
}
