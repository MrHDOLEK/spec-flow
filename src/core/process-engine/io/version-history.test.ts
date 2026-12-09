import { versionHistoryContract } from './version-history.contract.ts';
import { MemoryVersionHistory } from './version-history.fixture.ts';

const REPOSITORY = '/repositories/standing';

versionHistoryContract('MemoryVersionHistory', async () => {
  const history = new MemoryVersionHistory(REPOSITORY);
  return {
    history,
    repository: REPOSITORY,
    outside: '/elsewhere',
    copyPath: (branch) => `/repositories/standing-${branch}`,
    change: async (path, text) => history.change(path, text),
  };
});
