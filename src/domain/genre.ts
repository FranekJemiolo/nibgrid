import { z } from 'zod';

export const CANONICAL_GENRES = [
  'side-platformer',
  'top-down-action',
  'cozy-rpg',
  'twin-stick',
] as const;

export const GenreSchema = z.enum(CANONICAL_GENRES);
export type GameGenre = z.infer<typeof GenreSchema>;

export const GENRE_LABELS: Readonly<Record<GameGenre, string>> = {
  'side-platformer': 'Side-Platformer',
  'top-down-action': 'Top-Down Action',
  'cozy-rpg': 'Cozy RPG',
  'twin-stick': 'Twin-Stick Arena',
};

export function isTopDownGenre(genre: GameGenre): boolean {
  return genre !== 'side-platformer';
}

export function normalizeGenre(raw: unknown, fallback: GameGenre = 'side-platformer'): GameGenre {
  if (raw === 'top-down') {
    return 'top-down-action';
  }
  const parsed = GenreSchema.safeParse(raw);
  return parsed.success ? parsed.data : fallback;
}
