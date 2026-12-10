import { ACTORS } from './actor-names.ts';
import { TURN_ROLE } from './run-control-texts.ts';
import { BOUNDARY_CRITICS, boundaryOwner, criticOwner } from './step-loop-texts.ts';

const SLICE_KEY = /^S(\d+)$/;

const SLICE_ROLE = /^developer (\d+)(?:\s+|$)/;

const SLICE_ROLE_NAME = 'developer';

type KeyedRole = { readonly role: string; readonly key: string };

function criticRole(actor: string): string {
  return `critic of ${actor}`;
}

const KEYED_ROLES: readonly KeyedRole[] = [
  ...BOUNDARY_CRITICS.map((critic) => ({ role: `${criticRole('architect')}: ${critic.name}`, key: boundaryOwner(critic) })),
  ...ACTORS.map((actor) => ({ role: criticRole(actor), key: criticOwner(actor) })),
  { role: 'close', key: 'close' },
  { role: 'post-mortem', key: 'postmortem' },
];

export function paneRole(owner: string, session?: { role: string; noteActor: string }): string {
  const slice = SLICE_KEY.exec(owner)?.[1];
  if (slice !== undefined && (session === undefined || session.role === TURN_ROLE.slice)) return `${SLICE_ROLE_NAME} ${slice}`;
  return KEYED_ROLES.find((keyed) => keyed.key === owner)?.role ?? owner;
}

export function shownRole(agentKey: string, stage: string, lane?: string): string {
  return lane === undefined ? paneRole(agentKey) : paneRole(lane, { role: TURN_ROLE.slice, noteActor: stage });
}

export function rowRole(row: { readonly agentKey: string; readonly stage: string; readonly lane?: string }): string {
  return shownRole(row.agentKey, row.stage, row.lane);
}

function restAfter(words: string, role: string): string | undefined {
  if (!words.startsWith(role)) return undefined;
  const rest = words.slice(role.length);
  if (rest !== '' && !/^\s/.test(rest)) return undefined;
  return rest.trim();
}

export function storedKeyOf(words: string): { key: string; rest: string } | undefined {
  const trimmed = words.trim();
  const slice = SLICE_ROLE.exec(trimmed);
  if (slice) return { key: `S${slice[1]}`, rest: trimmed.slice(slice[0].length).trim() };
  for (const keyed of KEYED_ROLES) {
    const rest = restAfter(trimmed, keyed.role);
    if (rest !== undefined) return { key: keyed.key, rest };
  }
  return undefined;
}
