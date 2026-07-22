// ProWinTech Migration Suite — @pwt-ms/ai-adapters — adapter factory
import type { AiBackendConfig } from '@pwt-ms/types';
import type { IAiAdapter } from './interface';
import { ClaudeAdapter } from './adapters/claude.adapter';
import { OpenAiAdapter } from './adapters/openai.adapter';
import { OllamaAdapter } from './adapters/ollama.adapter';

export class AiAdapterFactory {
  static create(config: AiBackendConfig): IAiAdapter {
    switch (config.provider) {
      case 'claude':
        return new ClaudeAdapter(config);
      case 'openai':
      case 'azure-openai':
        return new OpenAiAdapter(config);
      case 'ollama':
        return new OllamaAdapter(config);
      default: {
        const exhausted: never = config.provider;
        throw new Error('Unknown AI provider: ' + String(exhausted));
      }
    }
  }
}
