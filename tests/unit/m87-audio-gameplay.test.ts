import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { encodeWav16 } from '../../src/audio/pcmPostProcess';
import { NibgridDatabase, NibgridRepository } from '../../src/db/database';
import { deriveAssetManifest } from '../../src/domain/assetManifest';
import {
  inferEventSignalForSfxCue,
  resolveAudioAssetRelativePath,
  resolveSfxSignalResPaths,
  synthesizeManifestSfxWav,
  validateManifestSfxBindings,
} from '../../src/domain/audioGameplay';
import { draftGameDesignSpec } from '../../src/domain/gameDesignSpec';
import { AudioAssetSchema, createDefaultAudioPostProcessConfig } from '../../src/domain/schemas';
import { exportGodotBotPlaytesterGd } from '../../src/export/godotBotPlaytesterExporter';
import { exportProjectGodot } from '../../src/export/godotGameKitExporter';
import { exportEventBusGd } from '../../src/export/godotMechanicsExporter';
import {
  assembleGodotSystemsFiles,
  exportMusicManagerGd,
  exportSfxManagerGd,
} from '../../src/export/godotSystemsExporter';
import { PlaytestReportSchema } from '../../src/processing/playtestTriage';
import { formatHashRoute, parseHashRoute } from '../../src/store/useAppStore';
import { seedCrimsonWhiskerDemoProject } from '../../src/sync/demoProjectSeeder';
import { collectAndValidateProjectGodotSyncFiles } from '../../src/sync/fsaaSyncEngine';

describe('M87: Audio Wired Into Gameplay', () => {
  it('infers canonical EventBus signal bindings for SFX cues and returns null for unknown names', () => {
    expect(inferEventSignalForSfxCue('sfx:jump')).toBe('jump');
    expect(inferEventSignalForSfxCue('sfx:hit')).toBe('hit');
    expect(inferEventSignalForSfxCue('sfx:pickup')).toBe('pickup');
    expect(inferEventSignalForSfxCue('sfx:death')).toBe('death');
    expect(inferEventSignalForSfxCue('sfx:boss_phase')).toBe('boss_phase');
    expect(inferEventSignalForSfxCue('sfx:ui_confirm')).toBe('ui_confirm');
    expect(inferEventSignalForSfxCue('sfx:ability_dash')).toBe('ability');
    expect(inferEventSignalForSfxCue('sfx:ability_double_jump')).toBe('ability');
    expect(inferEventSignalForSfxCue('mystery_fountain_ambience')).toBeNull();
  });

  it('emits EventBus signals, SfxManager.gd, adaptive MusicManager.gd, and SfxManager autoload in project.godot', () => {
    const busGd = exportEventBusGd();
    expect(busGd).toContain('signal player_jumped()');
    expect(busGd).toContain('signal enemy_hit(target_id: String, damage: float)');
    expect(busGd).toContain('signal combat_state_changed(in_combat: bool)');
    expect(busGd).toContain('signal boss_phase_changed(boss_id: String, phase_index: int)');
    expect(busGd).toContain('signal item_collected(item_id: String, quantity: int)');
    expect(busGd).toContain('signal player_died()');
    expect(busGd).toContain('signal audio_event_fired(event_name: String, res_path: String)');

    const sfxGd = exportSfxManagerGd({
      jump: 'res://audio/sfx_jump.wav',
      hit: 'res://audio/sfx_hit.wav',
      pickup: 'res://audio/sfx_pickup.wav',
      death: 'res://audio/sfx_death.wav',
      boss_phase: 'res://audio/sfx_boss_phase.wav',
    });
    expect(sfxGd).toContain('class_name NibgridSfxManager');
    expect(sfxGd).toContain('"jump": "res://audio/sfx_jump.wav"');
    expect(sfxGd).toContain('bus.connect("player_jumped", _on_player_jumped)');
    expect(sfxGd).toContain('bus.connect("enemy_hit", _on_enemy_hit)');
    expect(sfxGd).toContain('bus.connect("item_collected", _on_item_collected)');
    expect(sfxGd).toContain('bus.connect("player_died", _on_player_died)');
    expect(sfxGd).toContain('bus.connect("boss_phase_changed", _on_boss_phase_changed)');
    expect(sfxGd).toContain('func get_audio_events() -> Array[String]:');

    const musicGd = exportMusicManagerGd();
    expect(musicGd).toContain('&"explore": "res://audio/music_explore.wav"');
    expect(musicGd).toContain('&"combat": "res://audio/music_combat.wav"');
    expect(musicGd).toContain('&"boss": "res://audio/music_boss.wav"');
    expect(musicGd).toContain('bus.connect("combat_state_changed", _on_combat_state_changed)');
    expect(musicGd).toContain('bus.connect("boss_phase_changed", _on_boss_phase_changed)');
    expect(musicGd).toContain('func has_progression(expected: Array) -> bool:');

    const sysFiles = assembleGodotSystemsFiles(null, { jump: 'res://audio/sfx_jump.wav' });
    expect(sysFiles.map((f) => f.relativePath)).toContain('scripts/systems/SfxManager.gd');

    const projGodot = exportProjectGodot({
      projectName: 'AudioTest',
      templateId: 'side-platformer',
      includeEventBusAutoload: true,
      includeSfxAutoload: true,
      includeMusicAutoload: true,
    });
    expect(projGodot).toContain('EventBus="*res://scripts/core/EventBus.gd"');
    expect(projGodot).toContain('SfxManager="*res://scripts/systems/SfxManager.gd"');
    expect(projGodot).toContain('MusicManager="*res://scripts/systems/MusicManager.gd"');
  });

  it('catches unbound/unmarked manifest SFX and passes when bound to EventBus or marked unused', () => {
    const spec = draftGameDesignSpec({
      projectId: 'p-m87',
      title: 'Audio Audit Test',
      prompt: 'platformer test',
    });
    const manifest = deriveAssetManifest(spec, null, {});
    const dummyWav = encodeWav16({
      sampleRate: 22050,
      channels: 1,
      samples: new Float32Array([0, 0.25, -0.25, 0]),
    });
    void dummyWav;

    const jumpAsset = AudioAssetSchema.parse({
      id: 'a-jump',
      projectId: 'p-m87',
      name: 'sfx:jump',
      presetId: 'sfx_manifest',
      route: 'local-synth',
      modelId: 'offline-mock-local',
      wavBlobId: 'blob-1',
      variationBlobIds: [],
      postProcess: createDefaultAudioPostProcessConfig(),
      lufs: -14,
      durationSec: 0.2,
      createdAt: new Date().toISOString(),
    });

    // No eventSignal and no disposition -> caught by validator
    const manifestWithAudio = deriveAssetManifest(spec, null, { audioAssets: [jumpAsset] });
    const failed = validateManifestSfxBindings(manifestWithAudio, [jumpAsset]);
    expect(failed.ok).toBe(false);
    expect(failed.unboundIssues.some((i) => i.manifestItemId === 'sfx:jump')).toBe(true);

    // Bind sfx:jump via AudioAsset.eventSignal and mark all remaining manifest SFX as unused -> passes
    const boundJumpAsset = { ...jumpAsset, eventSignal: 'jump' as const };
    const dispositions: Record<string, 'unused'> = {};
    for (const item of manifest.items) {
      if (item.category === 'sfx' && item.id !== 'sfx:jump') {
        dispositions[item.id] = 'unused';
      }
    }

    const passed = validateManifestSfxBindings(manifestWithAudio, [boundJumpAsset], dispositions);
    expect(passed.ok).toBe(true);
    expect(passed.unboundIssues).toEqual([]);
    expect(passed.boundCount).toBe(1);
    expect(passed.unusedCount).toBe(manifest.items.filter((i) => i.category === 'sfx').length - 1);

    const signalPaths = resolveSfxSignalResPaths([boundJumpAsset], manifestWithAudio, dispositions);
    expect(signalPaths.jump).toBe('res://audio/sfx_jump.wav');
    expect(resolveAudioAssetRelativePath(boundJumpAsset, manifestWithAudio)).toBe(
      'audio/sfx_jump.wav',
    );
  });

  it('exports real audio WAVs, enforces strict SFX binding validation, and wires playtest bot transitions', async () => {
    const db = new NibgridDatabase(`nibgrid-m87-${Date.now()}`);
    try {
      const { project } = await seedCrimsonWhiskerDemoProject(db);
      const repo = new NibgridRepository(db);
      const [entities, spriteNodes, audioAssets, rooms] = await Promise.all([
        repo.listEntities(project.id),
        repo.listSpriteNodes(project.id),
        repo.listAudioAssets(project.id),
        repo.listRooms(project.id),
      ]);

      // Seeded demo project has auto-bound SFX + 3 music stems -> strict validation passes cleanly
      const cleanExport = await collectAndValidateProjectGodotSyncFiles(
        db,
        project,
        entities,
        spriteNodes,
        audioAssets,
        rooms,
        { gameKitTemplate: 'side-platformer', enforceSfxBindings: true },
      );
      expect(cleanExport.validation.ok).toBe(true);
      expect(cleanExport.validation.sfxBindingsOk).toBe(true);
      expect(cleanExport.validation.unboundSfxIssues).toEqual([]);

      const relPaths = new Set(cleanExport.files.map((f) => f.relativePath));
      expect(relPaths.has('audio/sfx_jump.wav')).toBe(true);
      expect(relPaths.has('audio/sfx_hit.wav')).toBe(true);
      expect(relPaths.has('audio/sfx_pickup.wav')).toBe(true);
      expect(relPaths.has('audio/music_explore.wav')).toBe(true);
      expect(relPaths.has('audio/music_combat.wav')).toBe(true);
      expect(relPaths.has('audio/music_boss.wav')).toBe(true);
      expect(relPaths.has('scripts/systems/SfxManager.gd')).toBe(true);
      expect(relPaths.has('audio/sfx_bindings.json')).toBe(true);

      // Remove eventSignal from jump asset -> strict validation catches it
      const strippedAssets = audioAssets.map((a) =>
        a.name === 'sfx:jump' ? { ...a, eventSignal: undefined } : a,
      );
      const unboundExport = await collectAndValidateProjectGodotSyncFiles(
        db,
        project,
        entities,
        spriteNodes,
        strippedAssets,
        rooms,
        { gameKitTemplate: 'side-platformer', enforceSfxBindings: true },
      );
      expect(unboundExport.validation.ok).toBe(false);
      expect(unboundExport.validation.sfxBindingsOk).toBe(false);
      expect(
        unboundExport.validation.unboundSfxIssues?.some((i) => i.manifestItemId === 'sfx:jump'),
      ).toBe(true);

      // Bot script & PlaytestReportSchema validate EventBus -> SfxManager & MusicManager transitions
      const botGd = exportGodotBotPlaytesterGd();
      expect(botGd).toContain('res://scripts/systems/SfxManager.gd');
      expect(botGd).toContain('"music_transitions": music_transitions');
      expect(botGd).toContain('has_progression", ["explore", "combat", "boss"]');
      expect(botGd).toContain('get_event_count", "jump"');
      expect(botGd).toContain('get_event_count", "hit"');
      expect(botGd).toContain('get_event_count", "pickup"');

      const parsedReport = PlaytestReportSchema.parse({
        ok: true,
        audio_events: ['jump', 'hit', 'pickup', 'boss_phase', 'death'],
        music_transitions: ['explore', 'combat', 'boss'],
        sfxVerified: true,
        musicVerified: true,
      });
      expect(parsedReport.music_transitions).toEqual(['explore', 'combat', 'boss']);
      expect(parsedReport.audio_events).toEqual(expect.arrayContaining(['jump', 'hit', 'pickup']));

      // Verify procedural cue synthesis helper produces valid RIFF WAV
      const synth = synthesizeManifestSfxWav('sfx:jump');
      expect(String.fromCharCode(...synth.wavBytes.slice(0, 4))).toBe('RIFF');
    } finally {
      await db.delete();
    }
  });

  it('round-trips deep-linked Hum-to-Sound Audio Foundry hash routes cleanly', () => {
    const hash = formatHashRoute({
      screen: 'audio',
      projectId: 'proj-42',
      initialSourceTab: 'mic-sketch',
      cueSlug: 'sfx:jump',
      cuePrompt: 'Crisp upward arcade jump swoosh SFX',
    });
    expect(hash).toContain('#/project/proj-42/audio?');
    expect(hash).toContain('mode=hum');
    expect(hash).toContain('cue=sfx%3Ajump');

    const parsed = parseHashRoute(hash);
    expect(parsed).toEqual({
      screen: 'audio',
      projectId: 'proj-42',
      initialSourceTab: 'mic-sketch',
      cueSlug: 'sfx:jump',
      cuePrompt: 'Crisp upward arcade jump swoosh SFX',
    });
  });
});
