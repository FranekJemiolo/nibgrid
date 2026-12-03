import { NibgridRepository, type NibgridDatabase } from '../db/database';
import {
  EntityAnimationClipSchema,
  EntityDefinitionSchema,
  type EntityAnimationClip,
  type EntityDefinition,
} from '../domain/entitySchema';
import {
  SpriteNodeSchema,
  createDefaultPostProcessConfig,
  type ArtBible,
  type Project,
  type ProviderConfig,
  type SpriteNode,
} from '../domain/schemas';
import {
  STANDARD_7_ANIMATION_CLIPS,
  evaluateClipCoherence,
  getStandardRestJoints,
  warpSpriteFrameWithPoseMls,
  type ClipCoherenceReport,
  type StandardAnimClipName,
  type StandardAnimClipPreset,
} from '../processing/animationSetCore';
import { sha256Bytes } from '../processing/hash';
import { decodePngBytesToRgba, encodeRgbaToPngBytes } from '../processing/png';
import { getPoseCyclePreset } from '../processing/posePresets';
import {
  packFramesToHorizontalStrip,
  renderOpenPoseFrame,
  sliceAndAlignPoseStrip,
  type PoseKeyframe,
  type SliceAndAlignPoseOptions,
} from '../processing/poseRigCore';
import type { RgbaBuffer } from '../processing/types';
import { classifyProviderError } from './errors';

export interface GeneratedAnimationClip {
  readonly name: StandardAnimClipName;
  readonly fps: number;
  readonly loop: boolean;
  readonly frameCount: number;
  readonly frames: readonly RgbaBuffer[];
  readonly strip: RgbaBuffer;
  readonly stripPngBytes: Uint8Array;
  readonly coherence: ClipCoherenceReport;
  readonly poseConditioningCount: number;
}

export interface FullAnimationSetResult {
  readonly clips: readonly GeneratedAnimationClip[];
  readonly totalFrames: number;
  readonly usedMlsFallback: boolean;
  readonly allCoherent: boolean;
  readonly providerLabel: string;
}

async function uploadComfyImage(
  baseUrl: string,
  pngBytes: Uint8Array,
  filename: string,
  signal?: AbortSignal,
): Promise<string> {
  const form = new FormData();
  const copy = new Uint8Array(pngBytes.byteLength);
  copy.set(pngBytes);
  form.append('image', new Blob([copy.buffer], { type: 'image/png' }), filename);
  form.append('type', 'input');
  form.append('overwrite', 'true');

  const res = await fetch(`${baseUrl}/upload/image`, {
    method: 'POST',
    body: form,
    signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw { status: res.status, responseText: text };
  }
  const json = (await res.json()) as { name?: string };
  return json.name?.trim() || filename;
}

async function runComfyPerFrameControlNetPose(params: {
  readonly baseUrl: string;
  readonly providerId: string;
  readonly refFilename: string;
  readonly clipName: StandardAnimClipName;
  readonly frameIndex: number;
  readonly keyframe: PoseKeyframe;
  readonly frameW: number;
  readonly frameH: number;
  readonly artBible: ArtBible;
  readonly sliceOpts: SliceAndAlignPoseOptions;
  readonly signal?: AbortSignal;
}): Promise<RgbaBuffer> {
  const poseBuf = renderOpenPoseFrame(params.keyframe, params.frameW, params.frameH);
  const posePng = encodeRgbaToPngBytes(poseBuf.data, poseBuf.width, poseBuf.height);
  const poseFilename = await uploadComfyImage(
    params.baseUrl,
    posePng,
    `nibgrid_pose_${params.clipName}_f${params.frameIndex}.png`,
    params.signal,
  );

  const workflow = {
    '1': {
      class_type: 'LoadImage',
      inputs: { image: params.refFilename, upload: 'image' },
    },
    '2': {
      class_type: 'LoadImage',
      inputs: { image: poseFilename, upload: 'image' },
    },
    '3': {
      class_type: 'ControlNetLoader',
      inputs: { control_net_name: 'control_v11p_sd15_openpose.pth' },
    },
    '4': {
      class_type: 'ControlNetApply',
      inputs: {
        strength: 0.9,
        control_net: ['3', 0],
        image: ['2', 0],
        positive: `${params.artBible.stylePrompt}, single frame "${params.clipName}" pose #${params.frameIndex}, match character identity from image 1`,
      },
    },
    '5': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: `${params.artBible.stylePrompt}, ${params.clipName} frame ${params.frameIndex}`,
      },
    },
    '6': {
      class_type: 'KSampler',
      inputs: {
        seed: 7000 + params.frameIndex,
        steps: 16,
        cfg: 7,
        model: ['1', 0],
        positive: ['4', 0],
      },
    },
    '7': {
      class_type: 'SaveImage',
      inputs: {
        filename_prefix: `nibgrid_${params.clipName}_f${params.frameIndex}`,
        images: ['6', 0],
      },
    },
  };

  const clientId = globalThis.crypto.randomUUID();
  const queueRes = await fetch(`${params.baseUrl}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: clientId,
      prompt: workflow,
      metadata: {
        clip: params.clipName,
        frameIndex: params.frameIndex,
        poseImage: poseFilename,
      },
    }),
    signal: params.signal,
  });
  if (!queueRes.ok) {
    const text = await queueRes.text().catch(() => '');
    throw { status: queueRes.status, responseText: text };
  }
  const { prompt_id: promptId } = (await queueRes.json()) as { prompt_id: string };

  for (let poll = 0; poll < 60; poll++) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const histRes = await fetch(`${params.baseUrl}/history/${encodeURIComponent(promptId)}`, {
      signal: params.signal,
    });
    if (histRes.ok) {
      const hist = (await histRes.json()) as Record<
        string,
        {
          outputs?: Record<
            string,
            { images?: { filename: string; subfolder?: string; type?: string }[] }
          >;
        }
      >;
      const outImg = Object.values(hist[promptId]?.outputs ?? {}).flatMap((o) => o.images ?? [])[0];
      if (outImg) {
        const viewUrl = `${params.baseUrl}/view?filename=${encodeURIComponent(outImg.filename)}&subfolder=${encodeURIComponent(outImg.subfolder ?? '')}&type=${encodeURIComponent(outImg.type ?? 'output')}`;
        const imgRes = await fetch(viewUrl, { signal: params.signal });
        const decoded = await decodePngBytesToRgba(new Uint8Array(await imgRes.arrayBuffer()));
        const sliced = sliceAndAlignPoseStrip(
          { width: decoded.width, height: decoded.height, data: decoded.rgba },
          1,
          [255, 0, 255],
          params.sliceOpts,
        );
        return sliced[0]!;
      }
    }
    await new Promise((r) => globalThis.setTimeout(r, 40));
  }
  throw new Error(
    `Timed out polling ComfyUI OpenPose ControlNet prompt "${promptId}" for ${params.clipName}[${params.frameIndex}].`,
  );
}

function synthesizeMlsClipFrames(
  sourceSprite: RgbaBuffer,
  preset: StandardAnimClipPreset,
  artBible: ArtBible,
): readonly RgbaBuffer[] {
  const restJoints = getStandardRestJoints();
  const posePreset = getPoseCyclePreset(preset.presetId);
  const frames: RgbaBuffer[] = [];

  for (let i = 0; i < posePreset.frames.length; i++) {
    const kf = posePreset.frames[i]!;
    const progress = posePreset.frames.length > 1 ? i / (posePreset.frames.length - 1) : 0;
    const hurtFlash = preset.name === 'hurt' ? (i === 1 ? 0.65 : i === 0 ? 0.35 : 0.1) : 0;
    const deathFade = preset.name === 'death' ? Math.max(0.35, 1 - progress * 0.55) : 1;
    const damping = preset.loop ? 0.28 : 0.42;

    frames.push(
      warpSpriteFrameWithPoseMls(sourceSprite, restJoints, kf, {
        scaleDamping: damping,
        paletteHex: artBible.palette,
        hurtFlash,
        deathFade,
      }),
    );
  }
  return frames;
}

/**
 * Generates all 7 gameplay animation clips (`idle`, `run`, `jump`, `fall`, `attack`, `hurt`, `death`)
 * from a single approved sprite via ComfyUI per-frame OpenPose ControlNet conditioning or
 * pure-TS client-side MLS puppet-warp offline fallback.
 */
export async function generateFullAnimationSetFromSprite(params: {
  readonly sourceSprite: RgbaBuffer;
  readonly artBible: ArtBible;
  readonly providerConfig: ProviderConfig;
  readonly clipNames?: readonly StandardAnimClipName[];
  readonly signal?: AbortSignal;
}): Promise<FullAnimationSetResult> {
  const wanted = params.clipNames ? new Set(params.clipNames) : null;
  const targetClips = STANDARD_7_ANIMATION_CLIPS.filter((c) => !wanted || wanted.has(c.name));
  const useComfy = params.providerConfig.kind === 'comfyui';
  const baseUrl =
    params.providerConfig.endpointUrl.trim().replace(/\/+$/, '') || 'http://127.0.0.1:8188';
  const sliceOpts: SliceAndAlignPoseOptions = {
    chromaTolerance: 42,
    groundMarginPx: 2,
    paletteHex: params.artBible.palette,
    snapToPalette: params.artBible.palette.length > 0,
  };

  let refFilename = '';
  if (useComfy) {
    const refPng = encodeRgbaToPngBytes(
      params.sourceSprite.data,
      params.sourceSprite.width,
      params.sourceSprite.height,
    );
    try {
      refFilename = await uploadComfyImage(
        baseUrl,
        refPng,
        'nibgrid_animset_ref.png',
        params.signal,
      );
    } catch (err) {
      throw classifyProviderError(err, {
        providerId: params.providerConfig.id,
        providerKind: 'comfyui',
        endpointUrl: baseUrl,
      });
    }
  }

  const clips: GeneratedAnimationClip[] = [];
  let totalFrames = 0;

  for (const clipSpec of targetClips) {
    const posePreset = getPoseCyclePreset(clipSpec.presetId);
    let frames: readonly RgbaBuffer[];
    let poseConditioningCount = 0;

    if (useComfy) {
      const comfyFrames: RgbaBuffer[] = [];
      try {
        for (let fIdx = 0; fIdx < posePreset.frames.length; fIdx++) {
          const rendered = await runComfyPerFrameControlNetPose({
            baseUrl,
            providerId: params.providerConfig.id,
            refFilename,
            clipName: clipSpec.name,
            frameIndex: fIdx,
            keyframe: posePreset.frames[fIdx]!,
            frameW: params.sourceSprite.width,
            frameH: params.sourceSprite.height,
            artBible: params.artBible,
            sliceOpts,
            signal: params.signal,
          });
          comfyFrames.push(rendered);
          poseConditioningCount++;
        }
      } catch (err) {
        throw classifyProviderError(err, {
          providerId: params.providerConfig.id,
          providerKind: 'comfyui',
          endpointUrl: baseUrl,
        });
      }
      frames = comfyFrames;
    } else {
      frames = synthesizeMlsClipFrames(params.sourceSprite, clipSpec, params.artBible);
    }

    const coherence = evaluateClipCoherence(clipSpec.name, frames, clipSpec.loop);
    const strip = packFramesToHorizontalStrip(frames);
    const stripPngBytes = encodeRgbaToPngBytes(strip.data, strip.width, strip.height);
    totalFrames += frames.length;

    clips.push({
      name: clipSpec.name,
      fps: clipSpec.fps,
      loop: clipSpec.loop,
      frameCount: frames.length,
      frames,
      strip,
      stripPngBytes,
      coherence,
      poseConditioningCount,
    });
  }

  return {
    clips,
    totalFrames,
    usedMlsFallback: !useComfy,
    allCoherent: clips.every((c) => c.coherence.coherent),
    providerLabel: useComfy
      ? `${params.providerConfig.displayName} (ControlNet OpenPose)`
      : 'Offline MLS Puppet-Warp ($0.00)',
  };
}

/**
 * Persists all generated clip horizontal strips as child `SpriteNode` records in Dexie
 * and updates `entity.clips` to reference all 7 clips (`idle`, `run`, `jump`, `fall`, `attack`, `hurt`, `death`).
 */
export async function commitFullAnimationSetToDb(
  database: NibgridDatabase,
  project: Project,
  entity: EntityDefinition,
  sourceNode: SpriteNode,
  result: FullAnimationSetResult,
): Promise<{
  readonly entity: EntityDefinition;
  readonly savedClipNodes: readonly SpriteNode[];
}> {
  const repo = new NibgridRepository(database);
  const nowIso = new Date().toISOString();
  const savedClipNodes: SpriteNode[] = [];
  const nextClips: EntityAnimationClip[] = [];
  const sourceSha = await sha256Bytes(
    encodeRgbaToPngBytes(
      result.clips[0]?.strip.data ?? new Uint8ClampedArray(4),
      Math.max(1, result.clips[0]?.strip.width ?? 1),
      Math.max(1, result.clips[0]?.strip.height ?? 1),
    ),
  );

  for (const clip of result.clips) {
    const blobRec = await repo.storeBlobDeduplicated(clip.stripPngBytes, 'image/png');
    const firstFrame = clip.frames[0];
    const fw = firstFrame?.width ?? project.artBible.targetWidth;
    const fh = firstFrame?.height ?? project.artBible.targetHeight;

    const clipNode = SpriteNodeSchema.parse({
      id: `${sourceNode.id}_anim_${clip.name}`,
      projectId: project.id,
      parentId: sourceNode.id,
      kind: 'generation',
      assetClass: 'character',
      imageBlobId: blobRec.id,
      processedBlobId: blobRec.id,
      postProcessConfig: createDefaultPostProcessConfig(fw, fh),
      sketchSha256: sourceNode.sketchSha256 || sourceSha,
      generationMeta: {
        providerId: sourceNode.generationMeta.providerId,
        modelId: result.usedMlsFallback ? 'mls-puppet-warp-v1' : 'comfyui-openpose-controlnet',
        seed: sourceNode.generationMeta.seed,
        adherence: 'strict',
        promptDelta: `animset:${entity.slug}:${clip.name}:${clip.frameCount}f`,
        compiledPrompt: `${entity.displayName} ${clip.name} animation strip (${clip.frameCount} frames @ ${clip.fps}fps)`,
        createdAt: nowIso,
      },
    });
    await repo.saveSpriteNode(clipNode);
    savedClipNodes.push(clipNode);

    nextClips.push(
      EntityAnimationClipSchema.parse({
        name: clip.name,
        spriteNodeId: clipNode.id,
        fps: clip.fps,
        loop: clip.loop,
        frameCount: clip.frameCount,
      }),
    );
  }

  const updatedEntity = EntityDefinitionSchema.parse({
    ...entity,
    clips: nextClips,
    updatedAt: Date.now(),
  });
  await repo.saveEntity(updatedEntity);

  return { entity: updatedEntity, savedClipNodes };
}
