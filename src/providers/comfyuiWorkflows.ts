import type { AdherenceLevel } from '../domain/schemas';

export const COMFYUI_WORKFLOW_VERSION = '1.0';

export const ADHERENCE_DENOISE_WEIGHTS: Record<AdherenceLevel, number> = {
  strict: 0.55,
  balanced: 0.72,
  loose: 0.88,
};

export const COMFYUI_PLACEHOLDER_TOKENS = [
  '{{PROMPT}}',
  '{{NEGATIVE}}',
  '{{SEED}}',
  '{{SKETCH_FILENAME}}',
  '{{MASK_FILENAME}}',
  '{{DENOISE}}',
] as const;

export type ComfyUiWorkflowGraph = Record<
  string,
  {
    class_type: string;
    inputs: Record<string, unknown>;
  }
>;

export const DEFAULT_COMFYUI_WORKFLOW_TEMPLATE: ComfyUiWorkflowGraph = {
  '1': {
    class_type: 'CheckpointLoaderSimple',
    inputs: {
      ckpt_name: 'sd_xl_base_1.0.safetensors',
    },
  },
  '2': {
    class_type: 'LoadImage',
    inputs: {
      image: '{{SKETCH_FILENAME}}',
      upload: 'image',
    },
  },
  '3': {
    class_type: 'VAEEncode',
    inputs: {
      pixels: ['2', 0],
      vae: ['1', 2],
    },
  },
  '4': {
    class_type: 'CLIPTextEncode',
    inputs: {
      text: '{{PROMPT}}',
      clip: ['1', 1],
    },
  },
  '5': {
    class_type: 'CLIPTextEncode',
    inputs: {
      text: '{{NEGATIVE}}',
      clip: ['1', 1],
    },
  },
  '6': {
    class_type: 'KSampler',
    inputs: {
      seed: '{{SEED}}',
      steps: 24,
      cfg: 7,
      sampler_name: 'euler',
      scheduler: 'normal',
      denoise: '{{DENOISE}}',
      model: ['1', 0],
      positive: ['4', 0],
      negative: ['5', 0],
      latent_image: ['3', 0],
    },
  },
  '7': {
    class_type: 'VAEDecode',
    inputs: {
      samples: ['6', 0],
      vae: ['1', 2],
    },
  },
  '8': {
    class_type: 'SaveImage',
    inputs: {
      filename_prefix: 'nibgrid_sprite',
      images: ['7', 0],
    },
  },
};

export interface InjectComfyUiWorkflowParams {
  baseTemplate?: ComfyUiWorkflowGraph;
  customTemplateJson?: string;
  prompt: string;
  negativePrompt: string;
  seed: number;
  adherence: AdherenceLevel;
  sketchFilename: string;
  maskFilename?: string;
  heroReferenceFilenames?: readonly string[];
  ipAdapterWeight?: number;
}

export interface InjectedComfyUiWorkflow {
  workflowVersion: string;
  denoise: number;
  prompt: ComfyUiWorkflowGraph;
}

function deepCloneValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => deepCloneValue(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = deepCloneValue(entry);
    }
    return out as T;
  }
  return value;
}

function replacePlaceholders(value: unknown, tokens: Record<string, string | number>): unknown {
  if (typeof value === 'string') {
    const exactMatch = tokens[value];
    if (exactMatch !== undefined) {
      return exactMatch;
    }
    let replaced = value;
    for (const [token, replacement] of Object.entries(tokens)) {
      if (replaced.includes(token)) {
        replaced = replaced.split(token).join(String(replacement));
      }
    }
    return replaced;
  }

  if (Array.isArray(value)) {
    return value.map((item) => replacePlaceholders(item, tokens));
  }

  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      result[k] = replacePlaceholders(v, tokens);
    }
    return result;
  }

  return value;
}

function containsPlaceholderToken(value: unknown, token: string): boolean {
  if (typeof value === 'string') {
    return value.includes(token);
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsPlaceholderToken(item, token));
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value).some((entry) => containsPlaceholderToken(entry, token));
  }
  return false;
}

/**
 * Validates that a custom ComfyUI API workflow JSON string parses to a non-empty
 * graph of ComfyUI nodes and contains the required `{{PROMPT}}` injection token.
 */
export function validateComfyUiWorkflowTemplate(rawJson: string): ComfyUiWorkflowGraph {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    throw new Error('ComfyUI workflow template JSON cannot be empty.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('ComfyUI workflow template must be valid JSON.');
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('ComfyUI workflow template must be a JSON object keyed by node ID.');
  }

  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0) {
    throw new Error('ComfyUI workflow template must define at least one node.');
  }

  for (const [nodeId, nodeValue] of entries) {
    if (nodeValue === null || typeof nodeValue !== 'object' || Array.isArray(nodeValue)) {
      throw new Error(`ComfyUI node "${nodeId}" must be a JSON object.`);
    }
    const candidate = nodeValue as Record<string, unknown>;
    if (typeof candidate.class_type !== 'string' || !candidate.class_type.trim()) {
      throw new Error(
        `ComfyUI node "${nodeId}" is missing a valid "class_type" string (use API format, not UI export).`,
      );
    }
    if (
      candidate.inputs === null ||
      typeof candidate.inputs !== 'object' ||
      Array.isArray(candidate.inputs)
    ) {
      throw new Error(`ComfyUI node "${nodeId}" must include an "inputs" object.`);
    }
  }

  if (!containsPlaceholderToken(parsed, '{{PROMPT}}')) {
    throw new Error('ComfyUI workflow template must include the {{PROMPT}} placeholder token.');
  }

  return parsed as ComfyUiWorkflowGraph;
}

/**
 * Purely injects prompt, negativePrompt, seed, adherence denoise weight, and image filenames
 * into a cloned ComfyUI API workflow template without mutating the base template.
 */
export function injectComfyUiWorkflow(
  params: InjectComfyUiWorkflowParams,
): InjectedComfyUiWorkflow {
  const templateSource = params.customTemplateJson?.trim()
    ? validateComfyUiWorkflowTemplate(params.customTemplateJson)
    : (params.baseTemplate ?? DEFAULT_COMFYUI_WORKFLOW_TEMPLATE);

  const cloned = deepCloneValue(templateSource);
  const denoise = ADHERENCE_DENOISE_WEIGHTS[params.adherence];
  const heroRefs = (params.heroReferenceFilenames ?? []).filter((f) => f.trim().length > 0);
  const ipAdapterWeight = params.ipAdapterWeight ?? 0.78;
  const tokens: Record<string, string | number> = {
    '{{PROMPT}}': params.prompt,
    '{{NEGATIVE}}': params.negativePrompt,
    '{{SEED}}': params.seed,
    '{{SKETCH_FILENAME}}': params.sketchFilename,
    '{{MASK_FILENAME}}': params.maskFilename ?? params.sketchFilename,
    '{{DENOISE}}': denoise,
    '{{HERO_REF_FILENAME}}': heroRefs[0] ?? params.sketchFilename,
    '{{HERO_REF_SIDE_FILENAME}}': heroRefs[1] ?? heroRefs[0] ?? params.sketchFilename,
    '{{HERO_REF_BACK_FILENAME}}': heroRefs[2] ?? heroRefs[0] ?? params.sketchFilename,
    '{{IPADAPTER_WEIGHT}}': ipAdapterWeight,
  };

  const injected = replacePlaceholders(cloned, tokens) as ComfyUiWorkflowGraph;

  if (heroRefs.length > 0) {
    const hasIpAdapter = Object.values(injected).some(
      (n) => n.class_type === 'IPAdapterApply' || n.class_type === 'IPAdapterAdvanced',
    );
    if (!hasIpAdapter) {
      const kSamplerEntry = Object.entries(injected).find(([, n]) => n.class_type === 'KSampler');
      const baseModelRef = kSamplerEntry?.[1].inputs.model ?? ['1', 0];

      injected.hero_clip_vision = {
        class_type: 'CLIPVisionLoader',
        inputs: {
          clip_name: 'CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors',
        },
      };
      injected.hero_ipadapter_loader = {
        class_type: 'IPAdapterModelLoader',
        inputs: {
          ipadapter_file: 'ip-adapter-plus_sdxl_vit-h.safetensors',
        },
      };
      const loaderRefs: Array<[string, number]> = [];
      heroRefs.slice(0, 3).forEach((filename, idx) => {
        const loaderId = `hero_ref_loader_${idx}`;
        injected[loaderId] = {
          class_type: 'LoadImage',
          inputs: {
            image: filename,
            upload: 'image',
          },
        };
        loaderRefs.push([loaderId, 0]);
      });

      injected.hero_ipadapter_apply = {
        class_type: 'IPAdapterApply',
        inputs: {
          ipadapter: ['hero_ipadapter_loader', 0],
          clip_vision: ['hero_clip_vision', 0],
          image: loaderRefs[0]!,
          reference_images: loaderRefs,
          model: baseModelRef,
          weight: ipAdapterWeight,
          noise: 0.1,
          weight_type: 'linear',
          start_at: 0.0,
          end_at: 1.0,
        },
      };

      if (kSamplerEntry) {
        kSamplerEntry[1].inputs.model = ['hero_ipadapter_apply', 0];
      }
    }
  }

  return {
    workflowVersion: COMFYUI_WORKFLOW_VERSION,
    denoise,
    prompt: injected,
  };
}
