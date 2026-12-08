import { describe, expect, it } from 'vitest';
import { allowListOf } from '../../bridges/workflow-host/index.ts';
import { type ProcessExecutions, type ServedRoute, SUBJECT_PARAM } from '../../core/process-engine/api/index.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import { runRouteTable, WORKFLOW_PATH } from './run-server.root.ts';

const GOOD_SUBJECT = 'ZZ-1';
const BAD_SUBJECT = 'zz-1';
const OTHER_PART = 'part-1';
const PARAM = /:[A-Za-z]+/g;

function unused(): never {
  throw new Error('the allow list calls no reply');
}

const NO_EXECUTIONS: ProcessExecutions = { count: unused, prompts: unused, answer: unused, tell: unused, interrupt: unused, switchMode: unused, follow: unused };

const table = runRouteTable({
  executions: NO_EXECUTIONS,
  rows: async () => [],
  redactor: new SecretRedactor(),
  holdsSecret: () => false,
  followLines: async () => {},
});

const allowed = allowListOf(table, specFlow.subjectForm, WORKFLOW_PATH);

function keyed(route: ServedRoute): boolean {
  return route.path.includes(`:${SUBJECT_PARAM}`);
}

function requestPath(route: ServedRoute, subject: string): string {
  const path = route.path.replaceAll(`:${SUBJECT_PARAM}`, subject).replace(PARAM, OTHER_PART);
  return route.kind === 'host' ? `${WORKFLOW_PATH}${path}` : path;
}

describe('route table', () => {
  it('the allow list that the host builds from the table lets every route of the table through with a good subject', () => {
    const requests = table.map((route) => [route.method, requestPath(route, GOOD_SUBJECT)] as const);

    const verdicts = requests.map(([method, path]) => `${method} ${path} ${allowed(method, path).kind}`);

    expect(verdicts).toEqual(requests.map(([method, path]) => `${method} ${path} pass`));
  });

  it('the allow list refuses a bad subject on each route with an execution key, with the refusal of the subject form', () => {
    const routes = table.filter(keyed);

    const verdicts = routes.map((route) => allowed(route.method, requestPath(route, BAD_SUBJECT)));

    expect(verdicts).toEqual(routes.map(() => ({ kind: 'refused', status: 400, error: specFlow.subjectForm.refusal(BAD_SUBJECT) })));
  });

  it('the allow list refuses a path that the table does not hold', () => {
    const path = `${WORKFLOW_PATH}/restart`;

    const verdict = allowed('POST', path);

    expect(verdict).toEqual({ kind: 'refused', status: 403, error: 'this path is not on the server allow list' });
  });

  it('the table holds six routes per execution key, /interrupt and /mode among them', () => {
    const prefix = `/spec-run/runs/:${SUBJECT_PARAM}`;

    const routes = table.filter(keyed).map((route) => `${route.method} ${route.path.replace(prefix, '')}`);

    expect(routes).toEqual(['GET /prompts', 'POST /prompts/:id', 'POST /lines', 'POST /interrupt', 'POST /mode', 'GET /progress']);
  });
});
