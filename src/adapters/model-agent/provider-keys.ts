import { getProviderConfig, parseModelString } from '@mastra/core/llm';

export function providerKeyNames(model: string): readonly string[] | undefined {
  const { provider } = parseModelString(model);
  const names = provider === null ? undefined : getProviderConfig(provider)?.apiKeyEnvVar;
  if (names === undefined) return undefined;
  return typeof names === 'string' ? [names] : names;
}
