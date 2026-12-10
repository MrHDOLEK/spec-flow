import { describe, expect, it } from 'vitest';
import { paneRole, rowRole, storedKeyOf } from './pane-roles.ts';

describe('pane roles', () => {
  it('pane roles: an actor shows its name, a slice its developer number and a critic the actor it reads', () => {
    const roles = [
      paneRole('analyst', { role: 'actor', noteActor: 'analyst' }),
      paneRole('S2', { role: 'slice', noteActor: 'developer' }),
      paneRole('architect-critic', { role: 'critic', noteActor: 'architect' }),
    ];

    expect(roles).toEqual(['analyst', 'developer 2', 'critic of architect']);
  });

  it('pane roles: the lens critics, the close turn and the post-mortem show their own roles', () => {
    const roles = [
      paneRole('architect-boundary-scale', { role: 'critic', noteActor: 'architect' }),
      paneRole('architect-boundary-losing-option', { role: 'critic', noteActor: 'architect' }),
      paneRole('close', { role: 'close', noteActor: 'qa' }),
      paneRole('postmortem', { role: 'postmortem', noteActor: 'qa' }),
    ];

    expect(roles).toEqual(['critic of architect: scale', 'critic of architect: losing-option', 'close', 'post-mortem']);
  });

  it('pane roles: a row of the view during a critique names the critic of its stage', () => {
    const rows = [
      { agentKey: 'architect', stage: 'architect', step: 'critique' },
      { agentKey: 'qa', stage: 'qa', step: 'critique' },
    ];

    expect(rows.map(rowRole)).toEqual(['critic of architect', 'critic of qa']);
  });

  it('pane roles: a row of the view outside a critique shows the role of its lane, else of its agent key', () => {
    const rows = [
      { agentKey: 'S2', stage: 'developer', lane: 'S2', step: 'slice' },
      { agentKey: 'architect', stage: 'architect', step: 'settle' },
      { agentKey: 'researcher', stage: 'researcher', step: 'work' },
    ];

    expect(rows.map(rowRole)).toEqual(['developer 2', 'architect', 'researcher']);
  });

  it('pane roles: a role at the start of the words gives its stored key and the rest, the lens forms before the critic form', () => {
    const keys = [
      storedKeyOf('developer 2 fix X'),
      storedKeyOf('critic of architect: scale fix X'),
      storedKeyOf('critic of architect: losing-option fix X'),
      storedKeyOf('critic of architect fix X'),
      storedKeyOf('post-mortem fix X'),
      storedKeyOf('close fix X'),
    ];

    expect(keys).toEqual([
      { key: 'S2', rest: 'fix X' },
      { key: 'architect-boundary-scale', rest: 'fix X' },
      { key: 'architect-boundary-losing-option', rest: 'fix X' },
      { key: 'architect-critic', rest: 'fix X' },
      { key: 'postmortem', rest: 'fix X' },
      { key: 'close', rest: 'fix X' },
    ]);
  });

  it('pane roles: any other start gives no stored key', () => {
    const keys = [storedKeyOf('analyst fix X'), storedKeyOf('developer fix X'), storedKeyOf('critic of nobody fix X'), storedKeyOf('developer 2nd fix'), storedKeyOf('fix X')];

    expect(keys).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});
