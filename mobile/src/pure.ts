// Pure helpers (no React Native imports, so they can be checked with plain node).
import type { Visit } from './history';

// Visits younger than the kept time; 0 hours keeps nothing.
export const pruneVisits = (list: Visit[], hours: number, now: number) =>
  hours ? list.filter(v => v.at >= now - hours * 3600e3) : [];

// Case-insensitive, with Turkish I/İ/ı all taken as i (URLs are full of capital I).
const fold = (t: string) => t.replace(/[İIı]/g, 'i').toLowerCase();

// By title, page (its host included) or a found video's address.
export function searchVisits(list: Visit[], query: string) {
  const q = fold(query.trim());
  if (!q) return list;
  return list.filter(v => [v.title, v.page, ...v.items.map(f => f.url)].some(t => fold(t).includes(q)));
}

// The text is one web address and nothing else.
export const isLink = (text: string) => /^https?:\/\/\S+$/i.test(text.trim());

// A shareable address for what Kodi plays, or '' (a helper or other add-on item has none).
export function linkFrom(file: string) {
  const yt = file.match(/^plugin:\/\/plugin\.video\.youtube\/.*[?&]video_id=([\w-]+)/i);
  if (yt) return `https://youtu.be/${yt[1]}`;
  const url = file.split('|')[0]; // "url|Header=value"
  return /^https?:\/\//i.test(url) ? url : '';
}
