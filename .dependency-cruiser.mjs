import { cruiserOptions, cruiserRuleSet } from './src/import-guard/cruiser-rules.ts';
import { placeExclusions } from './src/import-guard/place-exclusions.ts';

export default {
  ...cruiserRuleSet(placeExclusions()),
  options: cruiserOptions(),
};
