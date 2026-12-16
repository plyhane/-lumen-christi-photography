import { randomInt } from 'node:crypto';

const CODE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const isCode = (code) => typeof code === 'string' && code.length <= 60 && CODE.test(code);
export const prefix = (code) => `galleries/${code}/`;
export const metaKey = (code) => `${prefix(code)}meta.json`;

// Random, so it says nothing about the client and cannot be guessed.
export const newCode = () => Array.from({ length: 12 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[randomInt(31)]).join('');

export function safeName(name) {
  const clean = String(name).normalize('NFKC').split(/[\\/]/).pop().replace(/[^\p{L}\p{N} ._()-]/gu, '_').trim().replace(/^\.+/, '');
  return clean.slice(-120);
}

const TYPES = { photo: /^image\/(jpeg|png|webp)$/, thumb: /^image\/jpeg$/, zip: /^application\/zip$/ };
const FOLDERS = { photo: 'photos', thumb: 'thumbs', zip: 'zip' };

export const MAX_BYTES = { photo: 50e6, thumb: 2e6, zip: 4.9e9 };
export const MAX_GALLERY_BYTES = 30e9;
export const MAX_GALLERY_FILES = 4000;
export const MAX_GALLERIES = 500;

// A gallery closes by itself after 30 days; the owner can add 14 days at a time. Nothing is deleted.
const DAY = 86_400_000;
export const OPEN_DAYS = 30;
export const EXTEND_DAYS = 14;
export const CLOSED = 'This gallery has closed. Please contact Lumen Christi Photography.';
// Closing time in milliseconds, or NaN if the stored dates are missing or broken.
const closingTime = (meta) => (meta.expires !== undefined ? Date.parse(meta.expires) : Date.parse(meta.created) + OPEN_DAYS * DAY);
export const closesAt = (meta) => {
  const time = closingTime(meta);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};
// A broken date counts as closed.
export const isClosed = (meta, now = Date.now()) => !(closingTime(meta) > now);
// From the current closing date while open, from now once closed (or if the date is broken).
export const extendedTo = (meta, now = Date.now()) => {
  const time = closingTime(meta);
  return new Date((Number.isFinite(time) ? Math.max(time, now) : now) + EXTEND_DAYS * DAY).toISOString();
};

// Returns the storage key for an upload, or null if it is not an allowed kind or size of file.
// A thumbnail is named after its photo, with ".jpg" added.
export function uploadKey(code, { name, type, kind, size }) {
  const file = safeName(name ?? '');
  if (!file || !Object.hasOwn(TYPES, kind) || !TYPES[kind].test(type)) return null;
  if (kind === 'zip' && !/\.zip$/i.test(file)) return null;
  if (!Number.isInteger(size) || size < 1 || size > MAX_BYTES[kind]) return null;
  return `${prefix(code)}${FOLDERS[kind]}/${file}${kind === 'thumb' ? '.jpg' : ''}`;
}

export function contents(code, objects) {
  const under = (folder) => objects.filter((o) => o.key.startsWith(`${prefix(code)}${folder}/`)).map((o) => ({ ...o, name: o.key.slice(prefix(code).length + folder.length + 1) }));
  const thumbs = new Map(under('thumbs').map((o) => [o.name, o.key]));
  const photos = under('photos')
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
    .map((o) => ({ name: o.name, size: o.size, key: o.key, thumbKey: thumbs.get(o.name + '.jpg') ?? o.key }));
  return { photos, zip: under('zip')[0] ?? null };
}
