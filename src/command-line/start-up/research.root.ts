import type { ProcessEntry } from '#engine/api';
import type { Redactor } from '#lib/secret-redaction';
import { alive } from '#lib/spawned-programs';
import { type ResearchChoices, researchLaunch } from './research-launch.ts';
import { wiringAdapters } from './wiring-adapters.ts';

export type RowPlace = { readonly env: NodeJS.ProcessEnv; readonly redactor: Redactor };

export async function researchRow(place: RowPlace, choices: ResearchChoices): Promise<ProcessEntry> {
  const [api, { research }, adapters] = await Promise.all([import('#processes/research/api'), import('#processes/research/dsl'), wiringAdapters()]);
  const texts = { missingKey: api.missingModelKeyText, missingModel: api.missingModelText, unknownProvider: api.unknownProviderText, accountRefusal: api.accountRefusalText, browserRefusal: api.browserRefusalText, providerModel: api.providerModelText };
  const named = { definition: research, runners: api.RESEARCH_RUNNERS, roles: api.RESEARCH_ROLES, modelRunner: api.MODEL_RUNNER, browsingRole: api.BROWSING_ROLE, systemPrompt: api.researchSystemPrompt, texts };
  return async (subject, entry) => {
    if (!research.subjectForm.holds(subject)) return { status: 'refused', message: research.subjectForm.refusal(subject) };
    const launch = researchLaunch({ ...place, key: api.researchKeyOf(subject), entry, choices, research: named, adapters });
    try {
      return await api.researchEntry({ definition: research, runners: launch.runners, cwd: launch.cwd, alive })(subject, entry);
    } finally {
      await launch.release();
    }
  };
}
