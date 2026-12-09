import type { Describable } from '../descriptions/index.ts';
import type { ActionFacts, ActionReport, PlaceFacts } from '../values/index.ts';
import type { Documents } from './documents.port.ts';
import type { VersionHistory } from './version-history.port.ts';

export interface PostAction extends Describable {
  readonly key: string;
  after(input: ActionFacts): Promise<ActionReport>;
}

export type ActionPorts = { readonly documents: Documents; readonly history: VersionHistory };

export type ActionPlace = { readonly ports: ActionPorts; readonly place: PlaceFacts };

export type PostActionFactory = (ports: ActionPorts) => PostAction;
