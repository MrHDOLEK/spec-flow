import { parseSync } from 'oxc-parser';

type SyntaxNode = { readonly type: string; readonly start: number; readonly end: number; readonly [key: string]: unknown };

export type SourceName = { readonly name: string; readonly method: boolean };

export type SourceFacts = {
  readonly exportedNames: readonly SourceName[];
  readonly members: readonly SourceName[];
  readonly memberWrites: readonly { readonly root: string; readonly line: number }[];
  readonly heritage: readonly { readonly name: string; readonly source: string | undefined }[];
  readonly typedCalls: readonly { readonly type: string; readonly method: string; readonly line: number }[];
  readonly computedImports: readonly number[];
};

const STRING_LITERAL = /^(['"]).*\1$/s;
const PLAIN_TEMPLATE = /^`[^$`]*`$/;
const FUNCTION_TYPES = new Set(['FunctionExpression', 'ArrowFunctionExpression', 'TSFunctionType']);

function isNode(value: unknown): value is SyntaxNode {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';
}

function children(node: SyntaxNode): SyntaxNode[] {
  return Object.entries(node).flatMap(([key, value]) => {
    if (key === 'parent') return [];
    if (Array.isArray(value)) return value.filter(isNode);
    return isNode(value) ? [value] : [];
  });
}

function walk(node: SyntaxNode, visit: (node: SyntaxNode) => void): void {
  visit(node);
  for (const child of children(node)) walk(child, visit);
}

function keyName(key: unknown): string | undefined {
  if (!isNode(key)) return undefined;
  if (key.type === 'Identifier') return key.name as string;
  if (key.type === 'Literal' && typeof key.value === 'string') return key.value;
  return undefined;
}

function isPublicMember(node: SyntaxNode): boolean {
  return node.accessibility !== 'private' && isNode(node.key) && node.key.type !== 'PrivateIdentifier' && node.kind !== 'constructor';
}

function typeMembers(declaration: SyntaxNode): SourceName[] {
  const found: SourceName[] = [];
  walk(declaration, (node) => {
    if (node.type === 'TSMethodSignature' || node.type === 'TSPropertySignature') {
      const name = keyName(node.key);
      const annotation = (node.typeAnnotation as SyntaxNode | undefined)?.typeAnnotation;
      if (name !== undefined) found.push({ name, method: node.type === 'TSMethodSignature' || (isNode(annotation) && FUNCTION_TYPES.has(annotation.type)) });
    }
  });
  return found;
}

function classMembers(declaration: SyntaxNode): SourceName[] {
  const body = (declaration.body as SyntaxNode).body as SyntaxNode[];
  return body.filter(isPublicMember).flatMap((member) => {
    const name = keyName(member.key);
    if (name === undefined) return [];
    const value = member.value as SyntaxNode | undefined;
    return [{ name, method: member.type === 'MethodDefinition' || (isNode(value) && FUNCTION_TYPES.has(value.type)) }];
  });
}

function declaredNames(declaration: SyntaxNode): SourceName[] {
  if (declaration.type === 'VariableDeclaration') {
    return (declaration.declarations as SyntaxNode[]).flatMap((declarator) => {
      const name = keyName(declarator.id);
      const init = declarator.init as SyntaxNode | undefined;
      return name === undefined ? [] : [{ name, method: isNode(init) && FUNCTION_TYPES.has(init.type) }];
    });
  }
  const name = keyName(declaration.id);
  return name === undefined ? [] : [{ name, method: declaration.type === 'FunctionDeclaration' }];
}

function exportedFacts(program: SyntaxNode): { exportedNames: SourceName[]; members: SourceName[] } {
  const exportedNames: SourceName[] = [];
  const members: SourceName[] = [];
  for (const statement of program.body as SyntaxNode[]) {
    if (statement.type !== 'ExportNamedDeclaration' && statement.type !== 'ExportDefaultDeclaration') continue;
    const declaration = statement.declaration as SyntaxNode | undefined;
    for (const specifier of (statement.specifiers as SyntaxNode[] | undefined) ?? []) {
      const name = keyName(specifier.exported);
      if (name !== undefined) exportedNames.push({ name, method: false });
    }
    if (!isNode(declaration)) continue;
    exportedNames.push(...declaredNames(declaration));
    if (declaration.type === 'ClassDeclaration') members.push(...classMembers(declaration));
    if (declaration.type === 'TSInterfaceDeclaration' || declaration.type === 'TSTypeAliasDeclaration') members.push(...typeMembers(declaration));
  }
  return { exportedNames, members };
}

function memberChain(target: SyntaxNode): string[] {
  const names: string[] = [];
  let node: SyntaxNode = target;
  while (node.type === 'MemberExpression') {
    const property = node.property as SyntaxNode;
    names.unshift(property.type === 'PrivateIdentifier' ? (property.name as string) : (keyName(property) ?? ''));
    node = node.object as SyntaxNode;
  }
  if (node.type === 'Identifier') return [node.name as string, ...names];
  if (node.type === 'ThisExpression') return names;
  return [];
}

function typeReference(node: SyntaxNode): string | undefined {
  const annotation = (node.typeAnnotation as SyntaxNode | undefined)?.typeAnnotation;
  if (!isNode(annotation) || annotation.type !== 'TSTypeReference') return undefined;
  return keyName(annotation.typeName);
}

function bindingName(node: SyntaxNode): string | undefined {
  if (node.type === 'Identifier') return node.name as string;
  if (node.type === 'PropertyDefinition') {
    const key = node.key as SyntaxNode;
    return key.type === 'PrivateIdentifier' ? (key.name as string) : keyName(key);
  }
  return undefined;
}

export function sourceFacts(file: string, source: string, stateRoots: readonly string[] = [], callTypes: readonly string[] = []): SourceFacts {
  const parsed = parseSync(file, source);
  const program = parsed.program as unknown as SyntaxNode;
  const lineOf = (offset: number) => source.slice(0, offset).split('\n').length;
  const imports = new Map<string, string>();
  for (const statement of program.body as SyntaxNode[]) {
    if (statement.type !== 'ImportDeclaration') continue;
    for (const specifier of statement.specifiers as SyntaxNode[]) imports.set(keyName(specifier.local) ?? '', (statement.source as SyntaxNode).value as string);
  }
  const memberWrites: { root: string; line: number }[] = [];
  const heritage: { name: string; source: string | undefined }[] = [];
  const typed = new Map<string, string>();
  const calls: SyntaxNode[] = [];
  walk(program, (node) => {
    const written = node.type === 'AssignmentExpression' ? node.left : node.type === 'UpdateExpression' || (node.type === 'UnaryExpression' && node.operator === 'delete') ? node.argument : undefined;
    if (isNode(written) && written.type === 'MemberExpression') {
      const chain = memberChain(written);
      if (chain.length >= 2 && stateRoots.includes(chain[0] ?? '')) memberWrites.push({ root: chain.slice(0, 2).join('.'), line: lineOf(node.start) });
    }
    if ((node.type === 'ClassDeclaration' || node.type === 'ClassExpression') && isNode(node.superClass)) {
      const root = memberChain(node.superClass)[0] ?? keyName(node.superClass) ?? '';
      heritage.push({ name: root, source: imports.get(root) });
    }
    const type = typeReference(node);
    const name = bindingName(node);
    if (type !== undefined && name !== undefined && callTypes.includes(type)) typed.set(name, type);
    if (node.type === 'CallExpression') calls.push(node);
  });
  const typedCalls = calls.flatMap((call) => {
    const callee = call.callee as SyntaxNode;
    if (callee.type !== 'MemberExpression') return [];
    const chain = memberChain(callee);
    const receiver = chain[chain.length - 2];
    const type = receiver === undefined ? undefined : typed.get(receiver);
    return type === undefined ? [] : [{ type, method: chain[chain.length - 1] ?? '', line: lineOf(call.start) }];
  });
  const computedImports = parsed.module.dynamicImports
    .filter(({ moduleRequest }) => {
      const text = source.slice(moduleRequest.start, moduleRequest.end).trim();
      return !STRING_LITERAL.test(text) && !PLAIN_TEMPLATE.test(text);
    })
    .map(({ start }) => lineOf(start));
  return { ...exportedFacts(program), memberWrites, heritage, typedCalls, computedImports };
}
