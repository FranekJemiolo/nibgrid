import { encodeWav16 } from '../audio/pcmPostProcess';
import { synthesizeProceduralSfx } from '../audio/proceduralSynth';
import type { ProceduralSfxParams } from '../audio/types';
import { NibgridRepository } from '../db/database';
import {
  AudioAssetSchema,
  SocketDefinitionSchema,
  SpriteNodeSchema,
  createDefaultAudioPostProcessConfig,
  createDefaultShaderConfig,
  type AudioAsset,
  type Project,
  type ProviderConfig,
  type SpriteNode,
} from '../domain/schemas';
import {
  EntityDefinitionSchema,
  sanitizeEntitySlug,
  type EntityDefinition,
} from '../domain/entitySchema';
import { extractCollisionHull } from '../processing/collisionHull';
import {
  GDSHADER_PRESETS,
  getGdShaderPreset,
  type GdShaderPresetId,
} from '../processing/gdshaderPresets';
import { transpileGdShaderToWebGL2 } from '../processing/gdshaderTranspiler';
import { quantizeToPaletteOklab } from '../processing/paletteQuantize';
import { hexToRgbaColor } from '../processing/pixelEditorCore';
import { decodePngBytesToRgba, encodeRgbaToPngBytes } from '../processing/png';
import { runRegionInpaint } from '../providers/inpaintAdapter';
import type { StoredRoomRecord } from '../processing/roomLayoutCore';
import { slugifyAssetLabel } from './contextResolver';
import type { StagedAssetChange, StudioToolCall } from './studioToolRegistry';

export interface StudioToolExecutionContext {
  readonly database: import('../db/database').NibgridDatabase;
  readonly repo: NibgridRepository;
  readonly projectId: string;
  readonly project: Project;
  readonly spriteNodes: readonly SpriteNode[];
  readonly entities: readonly EntityDefinition[];
  readonly audioAssets: readonly AudioAsset[];
  readonly rooms: readonly StoredRoomRecord[];
  readonly providerConfig: ProviderConfig;
  readonly estimatedUsd: number;
  readonly options: { readonly customMask?: Uint8Array };
}

function buildMaskForRegion(
  width: number,
  height: number,
  region: 'center' | 'upper' | 'lower' | 'full',
): Uint8Array {
  const mask = new Uint8Array(width * height);
  const yStart = region === 'lower' ? Math.floor(height * 0.45) : 0;
  const yEnd = region === 'upper' ? Math.ceil(height * 0.55) : height;
  const xStart = region === 'center' ? Math.floor(width * 0.2) : 0;
  const xEnd = region === 'center' ? Math.ceil(width * 0.8) : width;

  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      mask[y * width + x] = 1;
    }
  }
  return mask;
}

function resolveEntityOrSpriteTarget(
  slugOrId: string,
  entities: readonly EntityDefinition[],
  spriteNodes: readonly SpriteNode[],
): { entity?: EntityDefinition; spriteNode?: SpriteNode } {
  const norm = slugifyAssetLabel(slugOrId);
  const entity =
    entities.find((e) => e.id === slugOrId || slugifyAssetLabel(e.slug) === norm) ??
    entities.find((e) => slugifyAssetLabel(e.displayName) === norm);

  const spriteNode =
    (entity
      ? spriteNodes.find((s) => s.id === entity.primarySpriteNodeId)
      : spriteNodes.find(
          (s) =>
            s.id === slugOrId ||
            slugifyAssetLabel(
              s.generationMeta.promptDelta || `${s.kind}_${s.generationMeta.seed}`,
            ) === norm,
        )) ?? spriteNodes[spriteNodes.length - 1];

  return { entity, spriteNode };
}

function buildGdShaderUniformPatch(source: string, tintHex?: string): string {
  if (!tintHex) return source;
  const c = hexToRgbaColor(tintHex);
  const r = (c[0] / 255).toFixed(3);
  const g = (c[1] / 255).toFixed(3);
  const b = (c[2] / 255).toFixed(3);
  const vec4Literal = `vec4(${r}, ${g}, ${b}, 1.0)`;

  if (/uniform\s+vec4\s+[A-Za-z0-9_]*color[A-Za-z0-9_]*\s*:[^=;]*=/i.test(source)) {
    return source.replace(
      /(uniform\s+vec4\s+[A-Za-z0-9_]*color[A-Za-z0-9_]*\s*:[^=;]*=\s*)([^;]+)(;)/i,
      `$1${vec4Literal}$3`,
    );
  }
  return `${source.trimEnd()}\nuniform vec4 tint_override : source_color = ${vec4Literal};\n`;
}

export type VisualStudioToolCall = Extract<
  StudioToolCall,
  {
    toolName:
      | 'inpaint_sprite_region'
      | 'repalette_sprites'
      | 'update_gdshader_uniforms'
      | 'add_or_move_socket'
      | 'recompute_colliders'
      | 'generate_sfx_cue';
  }
>;

export async function executeVisualStudioToolCall(
  call: VisualStudioToolCall,
  ctx: StudioToolExecutionContext,
): Promise<StagedAssetChange[]> {
  const { repo, projectId, project, spriteNodes, entities, providerConfig, estimatedUsd, options } =
    ctx;
  switch (call.toolName) {
    case 'inpaint_sprite_region': {
      const { spriteNode } = resolveEntityOrSpriteTarget(
        call.args.targetSlug,
        entities,
        spriteNodes,
      );
      if (!spriteNode) {
        throw new Error(`Target sprite "${call.args.targetSlug}" not found for inpainting.`);
      }
      const beforeBlobId = spriteNode.processedBlobId ?? spriteNode.imageBlobId;
      const blobRec = await repo.getBlob(beforeBlobId);
      if (!blobRec) {
        throw new Error(`Blob "${beforeBlobId}" not found.`);
      }
      const decoded = await decodePngBytesToRgba(new Uint8Array(await blobRec.bytes.arrayBuffer()));
      const mask =
        options.customMask && options.customMask.length === decoded.width * decoded.height
          ? options.customMask
          : buildMaskForRegion(decoded.width, decoded.height, call.args.maskRegion ?? 'upper');

      const inpaintRes = await runRegionInpaint(
        { width: decoded.width, height: decoded.height, data: decoded.rgba },
        mask,
        call.args.promptDelta,
        project.artBible,
        providerConfig,
        { snapToPalette: call.args.snapToPalette ?? true },
      );

      const outPng = encodeRgbaToPngBytes(
        inpaintRes.buffer.data,
        inpaintRes.buffer.width,
        inpaintRes.buffer.height,
      );
      const outBlob = await repo.storeBlobDeduplicated(outPng, 'image/png');
      const nextNode = SpriteNodeSchema.parse({
        ...spriteNode,
        processedBlobId: outBlob.id,
        inpaintHistory: [
          ...(spriteNode.inpaintHistory ?? []),
          {
            id: globalThis.crypto.randomUUID(),
            promptDelta: call.args.promptDelta,
            providerId: providerConfig.id,
            maskedPixels: inpaintRes.maskedPixels,
            createdAt: new Date().toISOString(),
          },
        ],
      });

      return [
        {
          changeId: globalThis.crypto.randomUUID(),
          toolName: 'inpaint_sprite_region',
          targetId: spriteNode.id,
          targetSlug: slugifyAssetLabel(call.args.targetSlug),
          kind: 'sprite',
          summary: `Inpainted region "${call.args.promptDelta}" (${inpaintRes.maskedPixels} px)`,
          beforeBlobId,
          afterBlobId: outBlob.id,
          estimatedUsd,
          status: 'pending',
          patch: { patchKind: 'sprite-node', spriteNode: nextNode },
        },
      ];
    }

    case 'repalette_sprites': {
      const staged: StagedAssetChange[] = [];
      for (const targetSlug of call.args.targetSlugs) {
        const { spriteNode } = resolveEntityOrSpriteTarget(targetSlug, entities, spriteNodes);
        if (!spriteNode) continue;
        const beforeBlobId = spriteNode.processedBlobId ?? spriteNode.imageBlobId;
        const blobRec = await repo.getBlob(beforeBlobId);
        if (!blobRec) continue;

        const decoded = await decodePngBytesToRgba(
          new Uint8Array(await blobRec.bytes.arrayBuffer()),
        );
        const quantized = quantizeToPaletteOklab(
          decoded.rgba,
          decoded.width,
          decoded.height,
          project.artBible.palette,
          { dither: call.args.dither ?? false },
        );

        // If an outline tint hex is requested, recolor 1px silhouette boundary pixels cleanly
        if (call.args.outlineTintHex) {
          const tint = hexToRgbaColor(call.args.outlineTintHex);
          const w = decoded.width;
          const h = decoded.height;
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const p = (y * w + x) * 4;
              if ((quantized[p + 3] ?? 0) < 128) continue;
              const isEdge =
                x === 0 ||
                x === w - 1 ||
                y === 0 ||
                y === h - 1 ||
                (quantized[((y - 1) * w + x) * 4 + 3] ?? 0) < 128 ||
                (quantized[((y + 1) * w + x) * 4 + 3] ?? 0) < 128 ||
                (quantized[(y * w + (x - 1)) * 4 + 3] ?? 0) < 128 ||
                (quantized[(y * w + (x + 1)) * 4 + 3] ?? 0) < 128;
              if (isEdge) {
                quantized[p] = tint[0];
                quantized[p + 1] = tint[1];
                quantized[p + 2] = tint[2];
              }
            }
          }
        }

        const outPng = encodeRgbaToPngBytes(quantized, decoded.width, decoded.height);
        const outBlob = await repo.storeBlobDeduplicated(outPng, 'image/png');
        const nextNode = SpriteNodeSchema.parse({
          ...spriteNode,
          processedBlobId: outBlob.id,
        });
        staged.push({
          changeId: globalThis.crypto.randomUUID(),
          toolName: 'repalette_sprites',
          targetId: spriteNode.id,
          targetSlug: slugifyAssetLabel(targetSlug),
          kind: 'sprite',
          summary: call.args.outlineTintHex
            ? `Snapped to ArtBible palette + ${call.args.outlineTintHex} outline`
            : `Snapped pixels to locked ArtBible palette (${project.artBible.palette.length} colors)`,
          beforeBlobId,
          afterBlobId: outBlob.id,
          estimatedUsd: 0,
          status: 'pending',
          patch: { patchKind: 'sprite-node', spriteNode: nextNode },
        });
      }
      if (staged.length === 0) {
        throw new Error('No matching sprites found to repalette.');
      }
      return staged;
    }

    case 'update_gdshader_uniforms': {
      const { entity, spriteNode } = resolveEntityOrSpriteTarget(
        call.args.targetSlug,
        entities,
        spriteNodes,
      );
      if (!entity && !spriteNode) {
        throw new Error(`Target "${call.args.targetSlug}" not found for shader update.`);
      }

      const preset: GdShaderPresetId =
        call.args.presetId && GDSHADER_PRESETS.some((p) => p.id === call.args.presetId)
          ? (call.args.presetId as GdShaderPresetId)
          : 'hit_flash';
      const currentShader =
        entity?.shaderConfig ?? spriteNode?.shaderConfig ?? createDefaultShaderConfig(preset);
      const baseSource =
        call.args.gdshaderSource ??
        currentShader.gdshaderSource ??
        getGdShaderPreset(preset).source;
      const nextSource = buildGdShaderUniformPatch(baseSource, call.args.tintHex);

      const transpiled = transpileGdShaderToWebGL2(nextSource);
      if (!transpiled.ok) {
        throw new Error(`Invalid Godot 4 shader patch: ${transpiled.errors[0]}`);
      }

      const nextUniformValues: Record<string, number | readonly number[] | boolean> = {
        ...currentShader.uniformValues,
      };
      if (call.args.uniformOverrides) {
        for (const [k, v] of Object.entries(call.args.uniformOverrides)) {
          if (typeof v === 'number' || typeof v === 'boolean') {
            nextUniformValues[k] = v;
          }
        }
      }

      const nextShader = {
        ...currentShader,
        presetId: preset,
        gdshaderSource: nextSource,
        uniformValues: nextUniformValues,
      };

      if (entity) {
        const nextEntity = EntityDefinitionSchema.parse({
          ...entity,
          shaderConfig: nextShader,
          updatedAt: Date.now(),
        });
        return [
          {
            changeId: globalThis.crypto.randomUUID(),
            toolName: 'update_gdshader_uniforms',
            targetId: entity.id,
            targetSlug: entity.slug,
            kind: 'shader',
            summary: `Updated ${preset} .gdshader${call.args.tintHex ? ` (tint ${call.args.tintHex})` : ''}`,
            textDiff: { before: currentShader.gdshaderSource, after: nextSource },
            estimatedUsd: 0,
            status: 'pending',
            patch: { patchKind: 'entity-def', entity: nextEntity },
          },
        ];
      }

      const targetSprite = spriteNode!;
      const nextNode = SpriteNodeSchema.parse({
        ...targetSprite,
        shaderConfig: nextShader,
      });
      return [
        {
          changeId: globalThis.crypto.randomUUID(),
          toolName: 'update_gdshader_uniforms',
          targetId: targetSprite.id,
          targetSlug: slugifyAssetLabel(call.args.targetSlug),
          kind: 'shader',
          summary: `Updated ${preset} shader${call.args.tintHex ? ` (${call.args.tintHex})` : ''}`,
          textDiff: { before: currentShader.gdshaderSource, after: nextSource },
          estimatedUsd: 0,
          status: 'pending',
          patch: { patchKind: 'sprite-node', spriteNode: nextNode },
        },
      ];
    }

    case 'add_or_move_socket': {
      const { spriteNode } = resolveEntityOrSpriteTarget(
        call.args.targetSlug,
        entities,
        spriteNodes,
      );
      if (!spriteNode) {
        throw new Error(`Target sprite "${call.args.targetSlug}" not found for socket edit.`);
      }
      const w = spriteNode.postProcessConfig?.targetWidth ?? project.artBible.targetWidth ?? 64;
      const h = spriteNode.postProcessConfig?.targetHeight ?? project.artBible.targetHeight ?? 64;
      const beforeSockets = spriteNode.sockets ?? [];
      const existingIdx = beforeSockets.findIndex((s) => s.name === call.args.socketName);
      const nextSocket = SocketDefinitionSchema.parse({
        id: existingIdx >= 0 ? beforeSockets[existingIdx]!.id : globalThis.crypto.randomUUID(),
        name: call.args.socketName,
        restPosPx: {
          x: Math.round((call.args.normX ?? 0.5) * w),
          y: Math.round((call.args.normY ?? 0.5) * h),
        },
        baseAngleDeg: call.args.baseAngleDeg ?? 0,
      });

      const nextSockets = [...beforeSockets];
      if (existingIdx >= 0) {
        nextSockets[existingIdx] = nextSocket;
      } else {
        nextSockets.push(nextSocket);
      }
      const nextNode = SpriteNodeSchema.parse({
        ...spriteNode,
        sockets: nextSockets,
      });

      return [
        {
          changeId: globalThis.crypto.randomUUID(),
          toolName: 'add_or_move_socket',
          targetId: spriteNode.id,
          targetSlug: slugifyAssetLabel(call.args.targetSlug),
          kind: 'entity',
          summary: `${existingIdx >= 0 ? 'Moved' : 'Added'} M21 Marker2D socket "${nextSocket.name}" (${nextSocket.restPosPx.x}, ${nextSocket.restPosPx.y})`,
          textDiff: {
            before: JSON.stringify(beforeSockets, null, 2),
            after: JSON.stringify(nextSockets, null, 2),
          },
          estimatedUsd: 0,
          status: 'pending',
          patch: { patchKind: 'sprite-node', spriteNode: nextNode },
        },
      ];
    }

    case 'recompute_colliders': {
      const { spriteNode } = resolveEntityOrSpriteTarget(
        call.args.targetSlug,
        entities,
        spriteNodes,
      );
      if (!spriteNode) {
        throw new Error(`Target sprite "${call.args.targetSlug}" not found for collider trace.`);
      }
      const blobId = spriteNode.processedBlobId ?? spriteNode.imageBlobId;
      const blobRec = await repo.getBlob(blobId);
      if (!blobRec) {
        throw new Error(`Blob "${blobId}" not found.`);
      }
      const decoded = await decodePngBytesToRgba(new Uint8Array(await blobRec.bytes.arrayBuffer()));
      const pivotNorm = spriteNode.postProcessConfig?.pivotNorm ?? { x: 0.5, y: 1 };
      const pivotPx = {
        x: Math.round(pivotNorm.x * decoded.width),
        y: Math.round(pivotNorm.y * decoded.height),
      };
      const hull = extractCollisionHull(
        { width: decoded.width, height: decoded.height, data: decoded.rgba },
        {
          kind: call.args.kind ?? 'convex-hull',
          maxVertices: call.args.maxVertices ?? 8,
          pivotPx,
        },
      );

      const shapes = [
        {
          id: globalThis.crypto.randomUUID(),
          layer: 'collider' as const,
          kind: hull.kind,
          points: hull.vertices.map((v) => ({ x: v.x, y: v.y })),
          ...(hull.capsule
            ? { capsuleRadius: hull.capsule.radius, capsuleHeight: hull.capsule.height }
            : {}),
        },
      ];

      const beforeShapes = spriteNode.collisionShapes ?? [];
      const nextNode = SpriteNodeSchema.parse({
        ...spriteNode,
        collisionShapes: shapes,
      });

      return [
        {
          changeId: globalThis.crypto.randomUUID(),
          toolName: 'recompute_colliders',
          targetId: spriteNode.id,
          targetSlug: slugifyAssetLabel(call.args.targetSlug),
          kind: 'entity',
          summary: `Rebuilt ${hull.kind} collider (${hull.vertices.length} verts)`,
          textDiff: {
            before: JSON.stringify(beforeShapes, null, 2),
            after: JSON.stringify(shapes, null, 2),
          },
          estimatedUsd: 0,
          status: 'pending',
          patch: { patchKind: 'sprite-node', spriteNode: nextNode },
        },
      ];
    }

    case 'generate_sfx_cue': {
      const presetKind = call.args.proceduralPreset ?? 'hit';
      const synthParams: ProceduralSfxParams = {
        seed: Math.floor(Math.random() * 100000) + 101,
        durationSec: presetKind === 'footstep' ? 0.16 : presetKind === 'jump' ? 0.28 : 0.32,
        sampleRate: 44100,
        transientGain: 0.65,
        transientDecayMs: 14,
        transientFreqHz: presetKind === 'pickup' ? 1400 : presetKind === 'attack' ? 900 : 480,
        bodyGain: 0.75,
        bodyShape:
          presetKind === 'attack' ? 'sawtooth' : presetKind === 'pickup' ? 'sine' : 'triangle',
        bodyStartHz: presetKind === 'jump' ? 220 : presetKind === 'pickup' ? 520 : 340,
        bodyEndHz: presetKind === 'jump' ? 680 : presetKind === 'pickup' ? 1040 : 95,
        bodyAttackMs: 4,
        bodyDecayMs: 180,
        fmRatio: 1.5,
        fmDepth: 110,
        noiseGain: presetKind === 'footstep' ? 0.55 : 0.25,
        noiseDecayMs: 90,
        filterStartHz: 3200,
        filterEndHz: 750,
        filterQ: 2.0,
        bitDepth: 12,
        drive: 1.4,
      };
      const pcm = synthesizeProceduralSfx(synthParams);
      const wavBytes = encodeWav16(pcm);
      const wavBlob = await repo.storeBlobDeduplicated(wavBytes, 'audio/wav');
      const slug = sanitizeEntitySlug(call.args.cueName);
      const frameIdx = call.args.frameIndex ?? 0;

      const audioAsset: AudioAsset = AudioAssetSchema.parse({
        id: globalThis.crypto.randomUUID(),
        projectId,
        name: slug,
        presetId: `agent-${presetKind}`,
        route: 'local-synth',
        modelId: 'procedural-synth-v1',
        wavBlobId: wavBlob.id,
        variationBlobIds: [wavBlob.id],
        synthParams,
        postProcess: createDefaultAudioPostProcessConfig(),
        lufs: -14,
        durationSec: Number((pcm.samples.length / Math.max(1, pcm.sampleRate)).toFixed(3)),
        createdAt: new Date().toISOString(),
      });

      let updatedEntity: EntityDefinition | undefined;
      if (call.args.attachEntitySlug) {
        const ent = entities.find(
          (e) => slugifyAssetLabel(e.slug) === slugifyAssetLabel(call.args.attachEntitySlug!),
        );
        if (ent && ent.clips.length > 0) {
          const clipTarget =
            (call.args.clipName
              ? ent.clips.find((c) => c.name === call.args.clipName)
              : undefined) ?? ent.clips[0]!;
          updatedEntity = EntityDefinitionSchema.parse({
            ...ent,
            audioAssetIds: Array.from(new Set([...ent.audioAssetIds, audioAsset.id])),
            clips: ent.clips.map((c) =>
              c.name === clipTarget.name
                ? {
                    ...c,
                    frameAudioTriggers: {
                      ...(c.frameAudioTriggers ?? {}),
                      [String(frameIdx)]: audioAsset.id,
                    },
                  }
                : c,
            ),
            updatedAt: Date.now(),
          });
        }
      }

      return [
        {
          changeId: globalThis.crypto.randomUUID(),
          toolName: 'generate_sfx_cue',
          targetId: audioAsset.id,
          targetSlug: slug,
          kind: 'audio',
          summary: `Synthesized procedural "${slug}.wav"${updatedEntity ? ` bound to ${updatedEntity.slug}` : ''}`,
          afterBlobId: wavBlob.id,
          estimatedUsd: 0,
          status: 'pending',
          patch: {
            patchKind: 'audio-asset',
            audioAsset,
            ...(updatedEntity ? { updatedEntity } : {}),
          },
        },
      ];
    }
  }
}
