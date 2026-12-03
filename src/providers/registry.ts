import type { ProviderConfig } from '../domain/schemas';
import { AntigravityBridgeProvider } from './antigravityBridgeProvider';
import { antigravityAgentProvider } from './antigravityProvider';
import { ComfyUiProvider } from './comfyuiProvider';
import { GeminiProvider } from './geminiProvider';
import { offlineMockProvider } from './mockProvider';
import { OpenAiCompatibleProvider } from './openaiCompatibleProvider';
import type { ProviderAdapter } from './types';

export function resolveProviderAdapter(config: ProviderConfig): ProviderAdapter {
  if (config.kind === 'mock') {
    return offlineMockProvider;
  }
  if (config.kind === 'antigravity-agent') {
    return antigravityAgentProvider;
  }
  if (config.kind === 'antigravity-bridge') {
    return new AntigravityBridgeProvider(config);
  }
  if (config.kind === 'gemini') {
    return new GeminiProvider(config);
  }
  if (config.kind === 'comfyui') {
    return new ComfyUiProvider(config);
  }
  return new OpenAiCompatibleProvider(config);
}
