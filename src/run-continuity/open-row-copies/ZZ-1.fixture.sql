CREATE TABLE IF NOT EXISTS spec_run_snapshots (
  run_id TEXT PRIMARY KEY,
  spec_id TEXT NOT NULL,
  status TEXT NOT NULL,
  pid INTEGER NOT NULL,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT INTO spec_run_snapshots (run_id, spec_id, status, pid, data, updated_at) VALUES ('ZZ-1-mx9k0kcf-50889', 'ZZ-1', 'suspended', 999999, '{"runId":"ZZ-1-mx9k0kcf-50889","specId":"ZZ-1","status":"suspended","pid":999999,"actor":"developer","step":"work","openQuestions":[],"queue":[{"kind":"permission","owner":"developer","noteActor":"developer","sessionId":"00000000-0000-4000-8000-000000000001","tool":"Bash","inputHash":"fc0cfc69b62b","title":"<redacted text>","detail":"<redacted text>"}],"sessions":{"architect":{"role":"actor","noteActor":"architect","sessionId":"00000000-0000-4000-8000-000000000002"},"developer":{"role":"actor","noteActor":"developer","sessionId":"00000000-0000-4000-8000-000000000001"},"developer-critic":{"role":"critic","noteActor":"developer","sessionId":"00000000-0000-4000-8000-000000000003"},"qa":{"role":"actor","noteActor":"qa","sessionId":"00000000-0000-4000-8000-000000000004"}},"writtenLines":[{"note":"developer","text":"<redacted text>"},{"note":"developer","text":"<redacted text>"},{"note":"spec","text":"<redacted text>"}],"checkedAt":"2026-12-04T23:45:18.000Z","checkedCounts":{"analyst":14,"researcher":10,"architect":20,"developer":14,"qa":5,"spec":14},"auto":false,"findings":{},"postmortem":"none","stop":"permission-prompt","stopDetail":"<redacted text>"}', 1796428032207);
