// The sleep timer chosen from this phone, by Kodi, kept while the app runs.
export type Sleep = { value: number; label: string; until: number };

const chosen = new Map<string, Sleep>();

export const chosenSleep = (kodi: string) => chosen.get(kodi) ?? null;

export function keepSleep(kodi: string, sleep: Sleep | null) {
  if (sleep) chosen.set(kodi, sleep);
  else chosen.delete(kodi);
  return sleep;
}
