import { join } from 'node:path';
import { cruise, type ICruiseResult } from 'dependency-cruiser';
import { beforeAll, describe, expect, it } from 'vitest';
import { INSTALL_ROOT, installPath } from '../../lib/install-root/index.ts';
import { LAYERS, ROOTS } from '../boundary-map.ts';
import { cruiserOptions, cruiserRuleSet } from '../cruiser-rules.ts';
import './src/core/process-engine/api/process-composer.ts';
import './src/core/process-engine/dsl/engine-config-builder.ts';
import './src/core/process-engine/planning/host-step-bindings.ts';

const SKETCH_TREE = installPath('src/import-guard/layer-sketches');
const RANK_AND_PERMIT_CHECK = 'check 3:';

function rankAndPermitRules() {
  return cruiserRuleSet([]).forbidden?.filter((rule) => rule.comment?.startsWith(RANK_AND_PERMIT_CHECK)) ?? [];
}

describe('layer sketches', () => {
  let result: ICruiseResult;

  beforeAll(async () => {
    const { output } = await cruise(['src'], { ...cruiserOptions(), baseDir: SKETCH_TREE, validate: true, ruleSet: { forbidden: rankAndPermitRules() } }, { modules: [join(INSTALL_ROOT, 'node_modules')] });
    result = output as ICruiseResult;
  });

  it('run a rank rule for every engine layer below the top one', () => {
    const names = rankAndPermitRules().map((rule) => rule.name);

    expect(names).toEqual(expect.arrayContaining(LAYERS.slice(0, -1).map((layer) => `check-3-engine-${layer}-imports-above`)));
  });

  it('keep the rank of every layer', () => {
    const broken = result.summary.violations.map((violation) => `${violation.rule.name}: ${violation.from} → ${violation.to}`);

    expect(broken).toEqual([]);
  });

  it('sketch every layer of the engine', () => {
    const sketched = new Set(result.modules.flatMap((module) => LAYERS.filter((layer) => module.source.startsWith(`${ROOTS.engine}/${layer}/`))));

    expect(LAYERS.filter((layer) => !sketched.has(layer))).toEqual([]);
  });
});
