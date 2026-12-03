import { z } from 'zod';

export const CANONICAL_GENRES = [
  'side-platformer',
  'top-down-action',
  'cozy-rpg',
  'metroidvania',
  'twin-stick',
  'roguelite',
  'shmup',
] as const;

export const GenreSchema = z.enum(CANONICAL_GENRES);
export type GameGenre = z.infer<typeof GenreSchema>;

export const GENRE_LABELS: Readonly<Record<GameGenre, string>> = {
  'side-platformer': 'Side-Platformer',
  'top-down-action': 'Top-Down Action',
  'cozy-rpg': 'Cozy RPG',
  metroidvania: 'Metroidvania',
  'twin-stick': 'Twin-Stick Arena',
  roguelite: 'Roguelite Dungeon',
  shmup: "Shoot 'Em Up (Shmup)",
};

export function isTopDownGenre(genre: GameGenre): boolean {
  return genre !== 'side-platformer' && genre !== 'metroidvania';
}

export function normalizeGenre(raw: unknown, fallback: GameGenre = 'side-platformer'): GameGenre {
  if (raw === 'top-down') {
    return 'top-down-action';
  }
  const parsed = GenreSchema.safeParse(raw);
  return parsed.success ? parsed.data : fallback;
}
