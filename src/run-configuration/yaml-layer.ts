import { type Document, isAlias, isMap, isPair, isScalar, LineCounter, type Node, parseDocument, visit } from 'yaml';

export const LAYER_NAMES = ['defaults', 'user', 'repository', 'environment'] as const;
export type LayerName = (typeof LAYER_NAMES)[number];

export type ConfigurationPath = string[];

export type YamlLayer = {
  name: LayerName;
  file: string;
  data: unknown;
  lineOf(path: ConfigurationPath): number | undefined;
};

export class ConfigurationError extends Error {}

const CORE_TAG = /^tag:yaml\.org,2002:(str|int|float|bool|null|map|seq)$/;
const MERGE_KEY = '<<';

function startOffset(node: Node | null | undefined): number | undefined {
  return node?.range?.[0];
}

function refusal(document: Document): { offset: number; reason: string } | undefined {
  let found: { offset: number; reason: string } | undefined;
  const refuse = (node: Node | null | undefined, reason: string) => {
    found = { offset: startOffset(node) ?? 0, reason };
    return visit.BREAK;
  };
  visit(document, {
    Pair: (_, pair) => (isScalar(pair.key) && pair.key.value === MERGE_KEY ? refuse(pair.key, 'merge keys are not allowed') : undefined),
    Alias: (_, alias) => refuse(alias, 'aliases are not allowed'),
    Node: (_, node) => {
      if (isAlias(node)) return undefined;
      if (node.anchor) return refuse(node, 'anchors are not allowed');
      if (node.tag && !CORE_TAG.test(node.tag)) return refuse(node, `the tag ${node.tag} is not allowed`);
      return undefined;
    },
  });
  return found;
}

function keyOffset(document: Document, path: ConfigurationPath): number | undefined {
  let node: unknown = document.contents;
  let offset: number | undefined;
  for (const key of path) {
    if (!isMap(node)) return offset;
    const pair = node.items.find((item) => isPair(item) && isScalar(item.key) && String(item.key.value) === key);
    if (!pair || !isScalar(pair.key)) return offset;
    offset = startOffset(pair.key);
    node = pair.value;
  }
  return offset;
}

export function readLayer(name: LayerName, file: string, text: string): YamlLayer {
  const lines = new LineCounter();
  const document = parseDocument(text, { version: '1.2', merge: false, lineCounter: lines, prettyErrors: false, uniqueKeys: true });
  const [error] = document.errors;
  if (error) throw new ConfigurationError(`${file}:${lines.linePos(error.pos[0]).line} ${error.message.split('\n')[0]}`);
  const refused = refusal(document);
  if (refused) throw new ConfigurationError(`${file}:${lines.linePos(refused.offset).line} ${refused.reason}`);
  const contents = document.contents;
  if (contents !== null && !isMap(contents)) {
    throw new ConfigurationError(`${file}:${lines.linePos(startOffset(contents) ?? 0).line} the file must hold a map of keys`);
  }
  return {
    name,
    file,
    data: document.toJS() ?? {},
    lineOf: (path) => {
      const offset = keyOffset(document, path);
      return offset === undefined ? undefined : lines.linePos(offset).line;
    },
  };
}
