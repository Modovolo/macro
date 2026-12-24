SET LOCAL lock_timeout = '1s';

CREATE TABLE orchestration_workspaces (
    user_id TEXT PRIMARY KEY REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE CASCADE,
    revision BIGINT NOT NULL DEFAULT 1,
    threads JSONB NOT NULL CHECK (jsonb_typeof(threads) = 'array'),
    templates JSONB NOT NULL CHECK (jsonb_typeof(templates) = 'array'),
    next_due BIGINT
);
CREATE INDEX orchestration_due ON orchestration_workspaces (next_due) WHERE next_due IS NOT NULL;
