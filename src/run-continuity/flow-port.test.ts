import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { nextActor } from '../processes/spec-flow/values/index.ts';
import { type Actor, finished } from '../processes/spec-flow/values/index.ts';
import { folderRecord, type FolderRecord } from './folder-record.fixture.ts';
import { bumpActor, checkLoop, extendLimit, type GuardResult } from '../processes/spec-flow/io/index.ts';

type Scene = {
  record: FolderRecord;
  results: GuardResult[];
  started: number;
  refused: string;
};

type Check = { name: string; act: (scene: Scene) => Promise<void>; holds: (scene: Scene) => Promise<void> };

function count(scene: Scene, actor: string, text: string): number {
  return readFileSync(scene.record.notePath(actor), 'utf8')
    .split('\n')
    .filter((line) => line.includes(text)).length;
}

async function next(scene: Scene) {
  const notes = new Map<string, string | undefined>();
  for (const actor of ['analyst', 'researcher', 'architect', 'developer', 'qa']) {
    notes.set(actor, await scene.record.noteText(actor));
  }
  return nextActor(scene.record.place(), (actor: Actor) => finished(notes.get(actor)));
}

function lastSpecLine(scene: Scene): string {
  return scene.record.specText().trimEnd().split('\n').at(-1) ?? '';
}

function last(scene: Scene): GuardResult {
  const result = scene.results.at(-1);
  if (!result) throw new Error('no result yet');
  return result;
}

async function setUp(): Promise<Scene> {
  const record = folderRecord({ id: 'ZZ-1', title: 'A test', step: 'developer', status: 'doing', branch: 'main' });
  await record.openNote('qa');
  for (const line of [
    'work started: qa 1',
    'work written: qa 1',
    'feedback written: qa 1 red',
    'work started: qa 2',
    'work written: qa 2',
    'feedback written: qa 2 green',
  ]) {
    await record.noteLog('qa', line);
  }
  await record.openNote('developer');
  await record.sectionLine('developer', 'Critique', 'round 1: one should');
  await record.sectionLine('developer', 'Critique', 'round 2: green');
  await record.noteLog('developer', 'work written');
  await record.noteLog('developer', 'feedback written');
  await record.openNote('architect');
  for (const line of ['work written', 'feedback written', 'work written']) await record.noteLog('architect', line);
  return { record, results: [], started: 0, refused: '' };
}

const checks: Check[] = [
  {
    name: 'a rejected decision reopens its actor',
    act: async (scene) => {
      await scene.record.noteLog('architect', 'feedback written');
      scene.results.push(await bumpActor(scene.record, 'architect', 'doing', 'final review: D2 is wrong'));
    },
    holds: async (scene) => expect(await next(scene)).toBe('architect'),
  },
  {
    name: 'the developer builds again after the architect',
    act: async (scene) => {
      await scene.record.noteLog('architect', 'feedback written');
      scene.results.push(await bumpActor(scene.record, 'developer', 'doing', 'architect done'));
    },
    holds: async (scene) => expect(await next(scene)).toBe('developer'),
  },
  {
    name: 'qa runs again after the developer',
    act: async (scene) => {
      await scene.record.noteLog('developer', 'feedback written');
      scene.results.push(await bumpActor(scene.record, 'qa', 'doing', 'developer done'));
    },
    holds: async (scene) => expect(await next(scene)).toBe('qa'),
  },
  {
    name: 'a second bump into an open note adds no line',
    act: async (scene) => {
      scene.started = count(scene, 'qa', 'work started');
      scene.results.push(await bumpActor(scene.record, 'qa', 'doing', 'gate started'));
    },
    holds: async (scene) => expect(count(scene, 'qa', 'work started')).toBe(scene.started),
  },
  {
    name: 'a bump into an actor with no note creates none',
    act: async (scene) => {
      scene.results.push(await bumpActor(scene.record, 'researcher', 'doing', 'analyst done'));
    },
    holds: async (scene) => expect(await scene.record.noteText('researcher')).toBeUndefined(),
  },
  {
    name: 'three returns to an actor are allowed',
    act: async (scene) => {
      await scene.record.openNote('researcher');
      for (const attempt of [1, 2, 3]) {
        await scene.record.noteLog('researcher', 'feedback written');
        scene.results.push(await bumpActor(scene.record, 'researcher', 'doing', `again ${attempt}`));
      }
    },
    holds: async (scene) => {
      expect(count(scene, 'researcher', 'work started')).toBe(3);
      expect(scene.record.place().status).toBe('doing');
    },
  },
  {
    name: 'the fourth return stops the spec and asks',
    act: async (scene) => {
      await scene.record.noteLog('researcher', 'feedback written');
      scene.results.push(await bumpActor(scene.record, 'researcher', 'doing', 'again 4'));
    },
    holds: async (scene) => {
      expect(last(scene).kind).toBe('limit');
      expect(count(scene, 'researcher', 'work started')).toBe(3);
      expect(scene.record.place().status).toBe('blocked');
      expect(lastSpecLine(scene)).toContain('loop limit: researcher reentries');
    },
  },
  {
    name: 'a spec stopped at a limit waits at that actor',
    act: async () => {},
    holds: async (scene) => expect(await next(scene)).toBe('researcher'),
  },
  {
    name: 'an extension allows exactly what the owner gave',
    act: async (scene) => {
      await extendLimit(scene.record, 'researcher', 'reentries', '1');
      scene.results.push(await bumpActor(scene.record, 'researcher', 'doing', 'owner: one more'));
    },
    holds: async (scene) => {
      expect(last(scene).kind).toBe('passed');
      expect(count(scene, 'researcher', 'work started')).toBe(4);
      expect(scene.record.place().status).toBe('doing');
    },
  },
  {
    name: 'the limit holds again after the extension',
    act: async (scene) => {
      await scene.record.noteLog('researcher', 'feedback written');
      scene.results.push(await bumpActor(scene.record, 'researcher', 'doing', 'again 5'));
    },
    holds: async (scene) => expect(last(scene).kind).toBe('limit'),
  },
  {
    name: 'an extension that is no number is refused',
    act: async (scene) => {
      const extension = await extendLimit(scene.record, 'researcher', 'reentries', 'x');
      scene.refused = extension.kind === 'refused' ? extension.message : '';
    },
    holds: async (scene) => {
      expect(scene.refused).toBe("an extension is a number of attempts, not 'x'");
      expect(count(scene, 'researcher', 'limit extended: reentries x')).toBe(0);
    },
  },
  {
    name: 'the sixth round stops the spec',
    act: async (scene) => {
      for (const round of [3, 4, 5]) await scene.record.sectionLine('developer', 'Critique', `round ${round}: one should`);
      scene.results.push(await checkLoop(scene.record, 'developer', 'rounds'));
    },
    holds: async (scene) => {
      expect(last(scene).kind).toBe('limit');
      expect(scene.record.place().step).toBe('developer');
      expect(lastSpecLine(scene)).toContain('loop limit: developer rounds');
    },
  },
  {
    name: 'an extension allows one more round',
    act: async (scene) => {
      await extendLimit(scene.record, 'developer', 'rounds', '1');
      scene.results.push(await checkLoop(scene.record, 'developer', 'rounds'));
    },
    holds: async (scene) => expect(last(scene).kind).toBe('passed'),
  },
  {
    name: 'a work line that starts with round is no round',
    act: async (scene) => {
      await scene.record.sectionLine('developer', 'Work', 'round 6 fixes: a work note');
      scene.results.push(await checkLoop(scene.record, 'developer', 'rounds'));
    },
    holds: async (scene) => expect(last(scene).kind).toBe('passed'),
  },
  {
    name: 'the third critic in one entry stops the spec',
    act: async (scene) => {
      await scene.record.noteLog('researcher', 'work started: a new entry');
      for (let critic = 0; critic < 3; critic += 1) {
        scene.results.push(await checkLoop(scene.record, 'researcher', 'critics'));
      }
    },
    holds: async (scene) => {
      expect(scene.results.slice(-3).map((result) => result.kind)).toEqual(['passed', 'passed', 'limit']);
      expect(count(scene, 'researcher', 'critic started')).toBe(2);
    },
  },
  {
    name: 'a new entry starts the critic count again',
    act: async (scene) => {
      await scene.record.noteLog('researcher', 'work started: another entry');
      scene.results.push(await checkLoop(scene.record, 'researcher', 'critics'));
    },
    holds: async (scene) => expect(last(scene).kind).toBe('passed'),
  },
];

describe('flow port of the order and the loop limits', () => {
  checks.forEach((check, index) => {
    it(`flow: ${check.name}`, async () => {
      const scene = await setUp();
      for (const earlier of checks.slice(0, index + 1)) await earlier.act(scene);
      await check.holds(scene);
    });
  });
});
