import { z } from 'zod';

export const DEFAULT_CONSISTENCY_THRESHOLD = 0.75;
export const DEFAULT_MAX_AUTO_REROLLS = 2;

export const HeroSheetTurnaroundSchema = z.object({
  frontBlobId: z.string().min(1),
  sideBlobId: z.string().min(1).optional(),
  backBlobId: z.string().min(1).optional(),
});
export type HeroSheetTurnaround = z.infer<typeof HeroSheetTurnaroundSchema>;

export const HeroSheetPackSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  characterSlug: z
    .string()
    .trim()
    .min(1)
    .max(48)
    .regex(/^[a-z0-9][a-z0-9_-]*$/i, 'characterSlug must be an alphanumeric slug'),
  displayName: z.string().trim().min(1).max(80),
  turnaround: HeroSheetTurnaroundSchema,
  lockedPaletteHex: z.array(z.string().regex(/^#[0-9A-Fa-f]{6}$/)).min(1),
  silhouetteWidth: z.number().int().min(4).max(128).default(32),
  silhouetteHeight: z.number().int().min(4).max(128).default(32),
  silhouetteMaskBase64: z.string().min(1),
  embedding: z.array(z.number().finite()).min(8),
  consistencyThreshold: z.number().min(0.1).max(0.99).default(DEFAULT_CONSISTENCY_THRESHOLD),
  maxAutoRerolls: z.number().int().min(0).max(5).default(DEFAULT_MAX_AUTO_REROLLS),
  locked: z.boolean().default(true),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type HeroSheetPack = z.infer<typeof HeroSheetPackSchema>;
