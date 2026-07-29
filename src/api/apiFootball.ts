const BASE_URL = "https://v3.football.api-sports.io";
const API_KEY = import.meta.env.VITE_API_FOOTBALL_KEY as string | undefined;

interface ApiResponse<T> {
  response: T[];
  paging: { current: number; total: number };
  errors: Record<string, string> | unknown[];
}

async function apiGet<T>(path: string, params: Record<string, string | number>): Promise<ApiResponse<T>> {
  if (!API_KEY) {
    throw new Error("Missing VITE_API_FOOTBALL_KEY — add it to .env.local");
  }
  const qs = new URLSearchParams(
    Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))
  ).toString();
  const res = await fetch(`${BASE_URL}${path}?${qs}`, {
    headers: { "x-apisports-key": API_KEY },
  });
  if (!res.ok) {
    throw new Error(`API-Football request failed (${res.status}): ${path}`);
  }
  const data = (await res.json()) as ApiResponse<T>;
  const hasErrors = Array.isArray(data.errors) ? data.errors.length > 0 : Object.keys(data.errors ?? {}).length > 0;
  if (hasErrors) {
    throw new Error(`API-Football error on ${path}: ${JSON.stringify(data.errors)}`);
  }
  return data;
}

export interface ApiSquadPlayer {
  id: number;
  name: string;
  age: number;
  number: number;
  position: string;
}

export async function getSquad(teamId: number): Promise<ApiSquadPlayer[]> {
  const data = await apiGet<{ team: unknown; players: ApiSquadPlayer[] }>("/players/squads", { team: teamId });
  return data.response[0]?.players ?? [];
}
