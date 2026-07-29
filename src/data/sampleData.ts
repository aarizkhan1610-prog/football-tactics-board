import type { Player, Team } from "../types";

// Deterministic PRNG so the demo dataset is stable across reloads.
function mulberry32(seed: number) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(20260723);
const randInt = (min: number, max: number) => Math.floor(rand() * (max - min + 1)) + min;
const pick = <T,>(arr: T[]) => arr[randInt(0, arr.length - 1)];

const FIRST_NAMES = [
  "James", "Lucas", "Mateus", "Kwame", "Diego", "Marco", "Nathan", "Tariq",
  "Sven", "Rui", "Owen", "Kofi", "Hugo", "Theo", "Aiden", "Yusuf",
];
const LAST_NAMES = [
  "Whitfield", "Silva", "Okafor", "Bergman", "Moreau", "Castillo", "Bishop",
  "Adeyemi", "Novak", "Pereira", "Sinclair", "Haddad", "Lindqvist", "Duarte",
];

const FORMATION: { position: string; count: number }[] = [
  { position: "GK", count: 2 },
  { position: "DF", count: 5 },
  { position: "MF", count: 5 },
  { position: "FW", count: 4 },
];

function generateSquad(prefix: string): Player[] {
  const players: Player[] = [];
  let number = 1;
  const usedNames = new Set<string>();
  for (const group of FORMATION) {
    for (let i = 0; i < group.count; i++) {
      let name = `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`;
      while (usedNames.has(name)) name = `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`;
      usedNames.add(name);
      players.push({
        id: `${prefix}-${number}`,
        name,
        number: number++,
        position: group.position,
      });
    }
  }
  return players;
}

export const TEAMS: Team[] = [
  {
    id: "home",
    name: "Riverside FC",
    color: "#3b82f6",
    players: generateSquad("home"),
  },
  {
    id: "away",
    name: "Ashfield United",
    color: "#ef4444",
    players: generateSquad("away"),
  },
];
