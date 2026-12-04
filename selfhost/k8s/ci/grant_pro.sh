#!/usr/bin/env bash
# Give users the Professional role, which unlocks the Claude and GPT chat models
# (`read:professional_features`). Without Stripe nothing else grants it, so free
# accounts only get Gemini. The user must have signed in once. Safe to re-run.
# Usage: ci/grant_pro.sh EMAIL...
set -euo pipefail
[ $# -gt 0 ] || { echo "usage: ci/grant_pro.sh EMAIL..." >&2; exit 1; }
for email in "$@"; do
  kubectl -n macro exec -i postgres-0 -- psql -U user -d macrodb -v ON_ERROR_STOP=1 -v email="$email" <<'SQL'
INSERT INTO "RolesOnUsers" ("userId", "roleId")
SELECT id, 'professional_subscriber' FROM "User" WHERE lower(email) = lower(:'email')
ON CONFLICT DO NOTHING
RETURNING "userId";
SQL
done
