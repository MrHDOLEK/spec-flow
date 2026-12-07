import { readFileSync } from 'node:fs';
import type { IFlattenedRuleSet } from 'dependency-cruiser';
import extractDepcruiseConfig from 'dependency-cruiser/config-utl/extract-depcruise-config';
import { describe, expect, it } from 'vitest';
import { installPath } from '../lib/install-root/index.ts';
import { cruiserOptions, cruiserRuleSet } from './cruiser-rules.ts';
import { placeExclusions } from './place-exclusions.ts';

const CRUISER_CONFIG = '.dependency-cruiser.mjs';
const LINT_CRUISE = `depcruise --config ${CRUISER_CONFIG} src bin scripts`;

function ruleNames(rules: IFlattenedRuleSet): string[] {
  return [...(rules.forbidden ?? []), ...(rules.required ?? [])].map((rule) => rule.name ?? '').sort();
}

describe('cruiser wiring', () => {
  it('the cruiser config holds every rule of the map', async () => {
    const config = await extractDepcruiseConfig(installPath(CRUISER_CONFIG));

    const expected = ruleNames(cruiserRuleSet(placeExclusions()));

    expect(ruleNames(config)).toEqual(expected);
  });

  it('the cruiser config holds the options of the map', async () => {
    const config = await extractDepcruiseConfig(installPath(CRUISER_CONFIG));

    expect(config.options).toEqual(cruiserOptions());
  });

  it('npm run lint runs the cruiser config over src, bin and scripts', () => {
    const scripts = (JSON.parse(readFileSync(installPath('package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;

    expect(scripts.lint).toContain(LINT_CRUISE);
  });
});
