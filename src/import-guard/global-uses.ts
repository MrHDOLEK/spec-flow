import { parseSync } from 'oxc-parser';

type SyntaxNode = { readonly type: string; readonly start: number; readonly [key: string]: unknown };
type Scopes = readonly ReadonlySet<string>[];
type Visit = readonly [readonly SyntaxNode[], Scopes];

export type GlobalUse = { readonly line: number; readonly how: 'global' | 'globalObject' | 'escape' | 'unknownKey' | 'module' };
type Unwrapped = { readonly inner: SyntaxNode; readonly prefixes: readonly SyntaxNode[] };

const GLOBAL_OBJECTS: readonly string[] = ['globalThis', 'global'];
const TYPE_KEYS = new Set(['typeAnnotation', 'returnType', 'typeParameters', 'typeArguments', 'superTypeArguments', 'implements']);
const TYPE_WRAPPERS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'TSInstantiationExpression']);
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const VAR_SCOPES = new Set([...FUNCTIONS, 'StaticBlock']);
const LOOPS = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement']);
const CLASS_MEMBERS = new Set(['MethodDefinition', 'PropertyDefinition', 'AccessorProperty']);
const MODULE_LINKS = new Set(['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression']);

function isNode(value: unknown): value is SyntaxNode {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';
}

function nodes(value: unknown): SyntaxNode[] {
  if (Array.isArray(value)) return value.filter(isNode);
  return isNode(value) ? [value] : [];
}

function children(node: SyntaxNode): SyntaxNode[] {
  return Object.entries(node).flatMap(([key, value]) => (key === 'parent' || TYPE_KEYS.has(key) ? [] : nodes(value)));
}

function isTypeOnly(node: SyntaxNode): boolean {
  return node.type.startsWith('TS') || node.declare === true;
}

function stringValue(node: SyntaxNode): string | undefined {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && nodes(node.expressions).length === 0) return nodes(node.quasis).map((quasi) => (quasi.value as { cooked: string }).cooked).join('');
  return undefined;
}

function unwrapped(node: SyntaxNode): Unwrapped {
  if (node.type === 'ParenthesizedExpression' || TYPE_WRAPPERS.has(node.type)) return unwrapped(node.expression as SyntaxNode);
  if (node.type !== 'SequenceExpression') return { inner: node, prefixes: [] };
  const expressions = nodes(node.expressions);
  const last = unwrapped(expressions[expressions.length - 1] as SyntaxNode);
  return { inner: last.inner, prefixes: [...expressions.slice(0, -1), ...last.prefixes] };
}

function keyName(property: SyntaxNode): string | undefined {
  const key = property.key as SyntaxNode;
  if (property.computed !== true && key.type === 'Identifier') return key.name as string;
  return stringValue(key);
}

function patternNames(pattern: SyntaxNode): string[] {
  switch (pattern.type) {
    case 'Identifier':
      return [pattern.name as string];
    case 'ObjectPattern':
      return nodes(pattern.properties).flatMap((property) => patternNames(property.type === 'RestElement' ? property : (property.value as SyntaxNode)));
    case 'ArrayPattern':
      return nodes(pattern.elements).flatMap(patternNames);
    case 'RestElement':
      return patternNames(pattern.argument as SyntaxNode);
    case 'AssignmentPattern':
      return patternNames(pattern.left as SyntaxNode);
    case 'TSParameterProperty':
      return patternNames(pattern.parameter as SyntaxNode);
    default:
      return [];
  }
}

function patternExpressions(pattern: SyntaxNode): SyntaxNode[] {
  switch (pattern.type) {
    case 'ObjectPattern':
      return nodes(pattern.properties).flatMap((property) =>
        property.type === 'RestElement' ? patternExpressions(property) : [...(property.computed === true ? nodes(property.key) : []), ...patternExpressions(property.value as SyntaxNode)],
      );
    case 'ArrayPattern':
      return nodes(pattern.elements).flatMap(patternExpressions);
    case 'RestElement':
      return patternExpressions(pattern.argument as SyntaxNode);
    case 'AssignmentPattern':
      return [...patternExpressions(pattern.left as SyntaxNode), ...nodes(pattern.right)];
    case 'TSParameterProperty':
      return [...nodes(pattern.decorators), ...patternExpressions(pattern.parameter as SyntaxNode)];
    default:
      return nodes(pattern.decorators);
  }
}

function declarationNames(statement: SyntaxNode): string[] {
  const declared = statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration' ? statement.declaration : statement;
  if (!isNode(declared) || declared.declare === true) return [];
  if (declared.type === 'VariableDeclaration') return nodes(declared.declarations).flatMap((declarator) => patternNames(declarator.id as SyntaxNode));
  if (declared.type === 'ImportDeclaration' && declared.importKind !== 'type') return nodes(declared.specifiers).filter((specifier) => specifier.importKind !== 'type').flatMap((specifier) => patternNames(specifier.local as SyntaxNode));
  if (declared.type === 'FunctionDeclaration' || declared.type === 'ClassDeclaration' || declared.type === 'TSEnumDeclaration') return nodes(declared.id).flatMap(patternNames);
  return [];
}

function hoistedVarNames(node: SyntaxNode): string[] {
  if (VAR_SCOPES.has(node.type) || isTypeOnly(node)) return [];
  const own = node.type === 'VariableDeclaration' && node.kind === 'var' ? declarationNames(node) : [];
  return [...own, ...children(node).flatMap(hoistedVarNames)];
}

function bodyNames(statements: readonly SyntaxNode[]): string[] {
  return statements.flatMap(declarationNames);
}

function scope(scopes: Scopes, names: readonly string[]): Scopes {
  return [...scopes, new Set(names)];
}

function functionVisits(node: SyntaxNode, scopes: Scopes): Visit[] {
  const params = nodes(node.params);
  const body = nodes(node.body);
  const own = node.type === 'FunctionExpression' ? nodes(node.id).flatMap(patternNames) : [];
  const parameterScopes = scope(scopes, [...own, ...params.flatMap(patternNames)]);
  return [
    [[...nodes(node.decorators), ...params.flatMap(patternExpressions)], parameterScopes],
    [body, scope(parameterScopes, body.flatMap(hoistedVarNames))],
  ];
}

class GlobalUseWalk {
  readonly #name: string;
  readonly #modules: readonly string[];
  readonly #lineOf: (offset: number) => number;
  readonly uses: GlobalUse[] = [];

  constructor(name: string, modules: readonly string[], lineOf: (offset: number) => number) {
    this.#name = name;
    this.#modules = modules;
    this.#lineOf = lineOf;
  }

  program(program: SyntaxNode): void {
    const statements = nodes(program.body);
    this.#walkAll(statements, scope([], [...bodyNames(statements), ...statements.flatMap(hoistedVarNames)]));
  }

  #shadowed(name: string, scopes: Scopes): boolean {
    return scopes.some((each) => each.has(name));
  }

  #isGlobalObject(node: SyntaxNode, scopes: Scopes): boolean {
    const { inner } = unwrapped(node);
    if (inner.type === 'Identifier') return GLOBAL_OBJECTS.includes(inner.name as string) && !this.#shadowed(inner.name as string, scopes);
    return inner.type === 'MemberExpression' && GLOBAL_OBJECTS.includes(this.#propertyName(inner) ?? '') && this.#isGlobalObject(inner.object as SyntaxNode, scopes);
  }

  #propertyName(member: SyntaxNode): string | undefined {
    const property = member.property as SyntaxNode;
    return member.computed === true ? stringValue(property) : (property.name as string);
  }

  #found(node: SyntaxNode, how: GlobalUse['how']): void {
    this.uses.push({ line: this.#lineOf(node.start), how });
  }

  #walkAll(list: readonly SyntaxNode[], scopes: Scopes): void {
    for (const node of list) for (const [next, inner] of this.#visits(node, scopes)) this.#walkAll(next, inner);
  }

  #visits(node: SyntaxNode, scopes: Scopes): Visit[] {
    if (MODULE_LINKS.has(node.type)) return this.#moduleLink(node, scopes);
    if (node.type === 'Identifier') return this.#identifier(node, scopes);
    if (FUNCTIONS.has(node.type)) return functionVisits(node, scopes);
    if (isTypeOnly(node)) return [[TYPE_WRAPPERS.has(node.type) ? nodes(node.expression) : [], scopes]];
    if (CLASS_MEMBERS.has(node.type)) return [[[...nodes(node.decorators), ...(node.computed === true ? nodes(node.key) : []), ...nodes(node.value)], scopes]];
    switch (node.type) {
      case 'MemberExpression':
        return this.#member(node, scopes);
      case 'UnaryExpression':
        return node.operator === 'typeof' && this.#isGlobalObject(node.argument as SyntaxNode, scopes) ? [] : [[nodes(node.argument), scopes]];
      case 'Property':
        return [[[...(node.computed === true ? nodes(node.key) : []), ...nodes(node.value)], scopes]];
      case 'VariableDeclarator':
        return this.#declarator(node, scopes);
      case 'BlockStatement':
        return [[nodes(node.body), scope(scopes, bodyNames(nodes(node.body)))]];
      case 'StaticBlock':
        return [[nodes(node.body), scope(scopes, [...bodyNames(nodes(node.body)), ...nodes(node.body).flatMap(hoistedVarNames)])]];
      case 'SwitchStatement':
        return [
          [nodes(node.discriminant), scopes],
          [nodes(node.cases), scope(scopes, nodes(node.cases).flatMap((each) => bodyNames(nodes(each.consequent))))],
        ];
      case 'CatchClause':
        return [[[...nodes(node.param).flatMap(patternExpressions), ...nodes(node.body)], scope(scopes, nodes(node.param).flatMap(patternNames))]];
      case 'ClassDeclaration':
      case 'ClassExpression':
        return [[[...nodes(node.decorators), ...nodes(node.superClass), ...nodes(node.body)], node.type === 'ClassExpression' ? scope(scopes, nodes(node.id).flatMap(patternNames)) : scopes]];
      case 'LabeledStatement':
        return [[nodes(node.body), scopes]];
      case 'BreakStatement':
      case 'ContinueStatement':
      case 'MetaProperty':
        return [];
      default:
        return [[children(node), LOOPS.has(node.type) ? scope(scopes, [...nodes(node.init), ...nodes(node.left)].flatMap(declarationNames)) : scopes]];
    }
  }

  #identifier(node: SyntaxNode, scopes: Scopes): Visit[] {
    if (node.name === this.#name && !this.#shadowed(this.#name, scopes)) this.#found(node, 'global');
    if (this.#isGlobalObject(node, scopes)) this.#found(node, 'escape');
    return [];
  }

  #member(node: SyntaxNode, scopes: Scopes): Visit[] {
    const property = node.property as SyntaxNode;
    const computedProperty = node.computed === true ? [property] : [];
    if (this.#isGlobalObject(node, scopes)) {
      this.#found(node, 'escape');
      return [];
    }
    const object = unwrapped(node.object as SyntaxNode);
    if (!this.#isGlobalObject(object.inner, scopes)) return [[[node.object as SyntaxNode, ...computedProperty], scopes]];
    const name = this.#propertyName(node);
    if (name === this.#name) this.#found(node, 'globalObject');
    if (name === undefined) this.#found(node, 'escape');
    return [[[...object.prefixes, ...computedProperty], scopes]];
  }

  #declarator(node: SyntaxNode, scopes: Scopes): Visit[] {
    const pattern = node.id as SyntaxNode;
    const init = nodes(node.init).map(unwrapped);
    const fromGlobal = pattern.type === 'ObjectPattern' && init.some((each) => this.#isGlobalObject(each.inner, scopes));
    if (!fromGlobal) return [[[...patternExpressions(pattern), ...nodes(node.init)], scopes]];
    const keys = nodes(pattern.properties).map((property) => (property.type === 'Property' ? keyName(property) : undefined));
    if (keys.some((key) => key === this.#name)) this.#found(node, 'globalObject');
    if (keys.some((key) => GLOBAL_OBJECTS.includes(key ?? ''))) this.#found(node, 'escape');
    if (keys.some((key) => key === undefined)) this.#found(node, 'unknownKey');
    return [[[...patternExpressions(pattern), ...init.flatMap((each) => each.prefixes)], scopes]];
  }

  #moduleLink(node: SyntaxNode, scopes: Scopes): Visit[] {
    const source = nodes(node.source);
    if (source.some((each) => this.#modules.includes(stringValue(each) ?? ''))) this.#found(node, 'module');
    if (node.type === 'ImportExpression') return [[[...source, ...nodes(node.options)], scopes]];
    if (node.type !== 'ExportNamedDeclaration') return [];
    const locals = source.length === 0 ? nodes(node.specifiers).flatMap((specifier) => nodes(specifier.local)) : [];
    return [[[...nodes(node.declaration), ...locals], scopes]];
  }
}

export function globalUses(file: string, source: string, name: string, modules: readonly string[]): GlobalUse[] {
  const lineOf = (offset: number) => source.slice(0, offset).split('\n').length;
  const walk = new GlobalUseWalk(name, modules, lineOf);
  walk.program(parseSync(file, source).program as unknown as SyntaxNode);
  return walk.uses;
}
