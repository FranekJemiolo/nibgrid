import { encodeWav16, measurePeakDb } from '../audio/pcmPostProcess';
import { synthesizeProceduralSfx } from '../audio/proceduralSynth';
import type { AssetManifest } from './assetManifest';
import { sanitizeEntitySlug } from './entitySchema';
import type { AudioAsset, SfxSignalBinding } from './schemas';

export type ActiveSfxSignal = Exclude<SfxSignalBinding, 'unused'>;
export type ResolvedSfxSignalPaths = Partial<Record<ActiveSfxSignal, string>>;

export interface ManifestUnboundSfxIssue {
  readonly manifestItemId: string;
  readonly label: string;
  readonly assetId?: string;
  readonly reason: string;
}

export interface ManifestSfxValidationReport {
  readonly ok: boolean;
  readonly totalSfx: number;
  readonly boundCount: number;
  readonly unusedCount: number;
  readonly unboundIssues: readonly ManifestUnboundSfxIssue[];
}

/**
 * Infers the default Godot `EventBus` signal binding for a manifest SFX cue ID or asset name.
 * Returns `null` when no canonical cue/signal matches so callers can require explicit binding.
 */
export function inferEventSignalForSfxCue(cueIdOrName: string): SfxSignalBinding | null {
  const raw = cueIdOrName.trim().toLowerCase();
  if (!raw) return null;
  const slug = sanitizeEntitySlug(raw.replace(/^sfx:/, ''));

  if (raw === 'sfx:jump' || slug === 'jump' || slug.includes('jump')) {
    if (slug.includes('ability_')) return 'ability';
    return 'jump';
  }
  if (
    raw === 'sfx:hit' ||
    slug === 'hit' ||
    slug.includes('hit') ||
    slug.includes('impact') ||
    slug.includes('slash')
  ) {
    return 'hit';
  }
  if (
    raw === 'sfx:pickup' ||
    slug === 'pickup' ||
    slug.includes('pickup') ||
    slug.includes('chime') ||
    slug.includes('coin')
  ) {
    return 'pickup';
  }
  if (raw === 'sfx:death' || slug === 'death' || slug.includes('death') || slug.includes('die')) {
    return 'death';
  }
  if (
    raw === 'sfx:boss_phase' ||
    slug === 'boss_phase' ||
    slug.includes('boss_phase') ||
    slug.includes('boss')
  ) {
    return 'boss_phase';
  }
  if (raw === 'sfx:ui_confirm' || slug === 'ui_confirm' || slug.includes('confirm')) {
    return 'ui_confirm';
  }
  if (raw.startsWith('sfx:ability_') || slug.startsWith('ability_')) {
    return 'ability';
  }
  return null;
}

/**
 * Computes the deterministic Godot `res://audio/...` relative path (without `res://`)
 * for a saved project SFX or music stem asset.
 */
export function resolveAudioAssetRelativePath(
  asset: AudioAsset,
  manifest?: AssetManifest | null,
): string | null {
  const matchedManifestItem = manifest?.items.find((item) => item.matchedAssetId === asset.id);
  if (matchedManifestItem) {
    return matchedManifestItem.targetResPath.replace(/^res:\/\//i, '');
  }
  const lower = asset.name.trim().toLowerCase();
  if (lower.startsWith('music_explore') || asset.presetId === 'stem_explore') {
    return 'audio/music_explore.wav';
  }
  if (lower.startsWith('music_combat') || asset.presetId === 'stem_combat') {
    return 'audio/music_combat.wav';
  }
  if (lower.startsWith('music_boss') || asset.presetId === 'stem_boss') {
    return 'audio/music_boss.wav';
  }
  if (lower.startsWith('music-stem:')) {
    const stemSlug = sanitizeEntitySlug(lower.replace(/^music-stem:/, ''));
    return `audio/music_${stemSlug}.wav`;
  }
  if (lower.startsWith('sfx:')) {
    const cueSlug = sanitizeEntitySlug(lower.replace(/^sfx:/, ''));
    return `audio/sfx_${cueSlug}.wav`;
  }
  const slug = sanitizeEntitySlug(asset.name);
  if (asset.eventSignal && asset.eventSignal !== 'unused') {
    return slug.startsWith('sfx_') ? `audio/${slug}.wav` : `audio/sfx_${slug}.wav`;
  }
  return slug ? `audio/${slug}.wav` : null;
}

/**
 * Validates that every SFX entry in the M76 Asset Needs Manifest is either bound to an
 * `EventBus` gameplay signal (`jump`, `hit`, `pickup`, `death`, `boss_phase`, `ui_confirm`, `ability`)
 * or explicitly marked `'unused'`.
 */
export function validateManifestSfxBindings(
  manifest: AssetManifest,
  audioAssets: readonly AudioAsset[],
  dispositions?: Readonly<Record<string, SfxSignalBinding>>,
): ManifestSfxValidationReport {
  const assetById = new Map(audioAssets.map((a) => [a.id, a]));
  const sfxItems = manifest.items.filter((item) => item.category === 'sfx');

  let boundCount = 0;
  let unusedCount = 0;
  const unboundIssues: ManifestUnboundSfxIssue[] = [];

  for (const item of sfxItems) {
    const matchedAsset = item.matchedAssetId ? assetById.get(item.matchedAssetId) : undefined;
    const explicitDisposition = dispositions?.[item.id];
    const binding = explicitDisposition ?? matchedAsset?.eventSignal;

    if (binding === 'unused') {
      unusedCount++;
      continue;
    }
    if (binding) {
      boundCount++;
      continue;
    }

    unboundIssues.push({
      manifestItemId: item.id,
      label: item.label,
      ...(matchedAsset ? { assetId: matchedAsset.id } : {}),
      reason: matchedAsset
        ? `SFX asset "${matchedAsset.name}" (${item.id}) is not bound to any EventBus signal or marked unused.`
        : `Manifest SFX "${item.label}" (${item.id}) has no EventBus signal binding and is not marked unused.`,
    });
  }

  return {
    ok: unboundIssues.length === 0,
    totalSfx: sfxItems.length,
    boundCount,
    unusedCount,
    unboundIssues,
  };
}

/**
 * Resolves a signal-to-`res://` path lookup table consumed by `SfxManager.gd`.
 */
export function resolveSfxSignalResPaths(
  audioAssets: readonly AudioAsset[],
  manifest?: AssetManifest | null,
  dispositions?: Readonly<Record<string, SfxSignalBinding>>,
): ResolvedSfxSignalPaths {
  const resolved: ResolvedSfxSignalPaths = {};
  const assetById = new Map(audioAssets.map((a) => [a.id, a]));

  if (manifest) {
    for (const item of manifest.items) {
      if (item.category !== 'sfx') continue;
      const matchedAsset = item.matchedAssetId ? assetById.get(item.matchedAssetId) : undefined;
      const binding = dispositions?.[item.id] ?? matchedAsset?.eventSignal;
      if (!binding || binding === 'unused') continue;
      if (!resolved[binding]) {
        resolved[binding] = item.targetResPath;
      }
    }
  }

  for (const asset of audioAssets) {
    const binding = asset.eventSignal;
    if (!binding || binding === 'unused') continue;
    if (resolved[binding]) continue;
    const rel = resolveAudioAssetRelativePath(asset, manifest);
    if (rel) {
      resolved[binding] = `res://${rel}`;
    }
  }

  return resolved;
}

function hashCueSeed(seedText: string): number {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministic procedural 16-bit mono WAV synthesis for manifest/seeded SFX cues.
 */
export function synthesizeManifestSfxWav(
  cueId: string,
  seed?: number,
): {
  readonly wavBytes: Uint8Array;
  readonly durationSec: number;
  readonly lufs: number;
} {
  const effectiveSeed = seed ?? (hashCueSeed(cueId) || 101);
  const pcm = synthesizeProceduralSfx({
    seed: effectiveSeed,
    durationSec: 0.28,
    sampleRate: 22050,
    transientGain: 0.55,
    transientDecayMs: 12,
    transientFreqHz: 950,
    bodyGain: 0.6,
    bodyShape: cueId.includes('hit') || cueId.includes('death') ? 'sawtooth' : 'triangle',
    bodyStartHz: cueId.includes('jump') ? 280 : cueId.includes('pickup') ? 660 : 520,
    bodyEndHz: cueId.includes('jump') ? 680 : cueId.includes('pickup') ? 990 : 140,
    bodyAttackMs: 4,
    bodyDecayMs: 180,
    fmRatio: 1.5,
    fmDepth: 120,
    noiseGain: 0.18,
    noiseDecayMs: 90,
    filterStartHz: 3400,
    filterEndHz: 900,
    filterQ: 1.8,
    bitDepth: 16,
    drive: 1.4,
  });
  const wavBytes = encodeWav16(pcm);
  const peak = measurePeakDb(pcm);
  return {
    wavBytes,
    durationSec: 0.28,
    lufs: Number.isFinite(peak) ? Number((peak - 3).toFixed(2)) : -14,
  };
}

/**
 * Deterministic procedural 16-bit loopable WAV synthesis for adaptive music stems (`explore`, `combat`, `boss`).
 */
export function synthesizeMusicStemWav(
  stemId: 'explore' | 'combat' | 'boss',
  seedText: string,
): {
  readonly wavBytes: Uint8Array;
  readonly durationSec: number;
  readonly lufs: number;
} {
  const sampleRate = 22050;
  const durationSec = 0.6;
  const totalSamples = Math.round(sampleRate * durationSec);
  const samples = new Float32Array(totalSamples);
  const baseHz = stemId === 'boss' ? 110 : stemId === 'combat' ? 146.83 : 196;
  const chordRatios = stemId === 'boss' ? [1, 1.189, 1.498] : [1, 1.25, 1.5];
  const hashOffset = (hashCueSeed(seedText) % 7) * 0.01;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const env = Math.sin(Math.min(1, t / 0.05) * (Math.PI / 2)) * (1 - 0.15 * (t / durationSec));
    let val = 0;
    for (const r of chordRatios) {
      val += Math.sin(2 * Math.PI * (baseHz * r * (1 + hashOffset)) * t) * 0.22;
    }
    samples[i] = Math.max(-1, Math.min(1, val * env));
  }
  const buf = { sampleRate, channels: 1 as const, samples };
  const peak = measurePeakDb(buf);
  return {
    wavBytes: encodeWav16(buf),
    durationSec,
    lufs: Number.isFinite(peak) ? Number((peak - 3).toFixed(2)) : -16,
  };
}
