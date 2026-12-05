import roster from "../data/media-roster.json";

if (roster.agency_id !== "nxtg3n") throw new Error("Media roster must belong to NXTG3N");
export const agencyId = "nxtg3n";
export const mediaRoster = roster.athletes;
export function normalizePlayerName(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}
export function resolvePlayerName(name: string) {
  const key = normalizePlayerName(name);
  const matches = mediaRoster.filter((athlete) => athlete.active &&
    athlete.aliases.some((alias) => normalizePlayerName(alias) === key));
  return matches.length === 1 ? matches[0] : undefined;
}
