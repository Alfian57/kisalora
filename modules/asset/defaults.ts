export const DEFAULT_AVATAR_PREFIX = "default:";

export const DEFAULT_USER_AVATAR_KEYS = [
  "user-01",
  "user-02",
  "user-03",
  "user-04",
  "user-05",
  "user-06",
  "user-07",
  "user-08",
  "user-09",
  "user-10",
] as const;

export const DEFAULT_ADMIN_AVATAR_KEY = "admin-01" as const;

export type DefaultUserAvatarKey = (typeof DEFAULT_USER_AVATAR_KEYS)[number];
export type DefaultAvatarKey = DefaultUserAvatarKey | typeof DEFAULT_ADMIN_AVATAR_KEY;

const validDefaultAvatarKeys = new Set<string>([
  ...DEFAULT_USER_AVATAR_KEYS,
  DEFAULT_ADMIN_AVATAR_KEY,
]);

export const DEFAULT_PROJECT_THUMBNAIL_URL = "/defaults/project-thumbnail.webp";

export function parseDefaultAvatarKey(image: string | null | undefined): DefaultAvatarKey | null {
  if (!image || !image.startsWith(DEFAULT_AVATAR_PREFIX)) return null;
  const key = image.slice(DEFAULT_AVATAR_PREFIX.length).trim().toLowerCase();
  return validDefaultAvatarKeys.has(key) ? (key as DefaultAvatarKey) : null;
}

export function defaultAvatarToken(key: DefaultAvatarKey): string {
  return `${DEFAULT_AVATAR_PREFIX}${key}`;
}

export function defaultAvatarUrl(key: DefaultAvatarKey): string {
  return `/defaults/avatars/${key}.webp`;
}

export function isDefaultAvatarUrl(url: string | null | undefined): boolean {
  return Boolean(url && url.startsWith("/defaults/avatars/"));
}
