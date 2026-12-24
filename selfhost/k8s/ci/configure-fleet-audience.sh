#!/bin/sh
# Run from a workstation with kubectl access to the Keycloak deployment.
# See Fleet Manager's scripts/keycloak_macro_mcp.py for realm-level MCP setup.
# Like that script, separate the admin login realm from the target realm.
set -eu

if [ "$#" -gt 1 ]; then
    echo "Usage: $0 [macro-mcp-client-id]" >&2
    exit 1
fi
command -v kubectl >/dev/null 2>&1 || { echo 'kubectl is required.' >&2; exit 1; }

# Pass the script as an argument so stdin stays connected to the login prompts.
pod_script=$(cat <<'KEYCLOAK_SCRIPT'
set -eu

KCADM=/opt/keycloak/bin/kcadm.sh
REALM=workspace
ADMIN_REALM=$1
CLIENT_ID=${2:-c6f2305a-008c-46f4-a2d3-6f52f512aa23}
CALLBACK=https://macro.modovolo.com/cognition/mcp/servers/auth/callback
MAPPER_NAME=macro-fleet-audience

kc() {
    "$KCADM" "$@" --config "$SESSION_DIR/kcadm.config" -r "$REALM"
}

fail() {
    echo "$*" >&2
    exit 1
}

[ -x "$KCADM" ] || fail "Keycloak CLI not found in the pod at $KCADM."
default_admin=${KEYCLOAK_ADMIN:-admin}
printf 'Keycloak admin username in %s [%s]: ' "$ADMIN_REALM" "$default_admin" >&2
IFS= read -r admin_user || fail 'No username entered; run from an interactive terminal.'
admin_user=${admin_user:-$default_admin}
unset KC_CLI_PASSWORD

umask 077
SESSION_DIR=$(mktemp -d)
trap 'rm -rf "$SESSION_DIR"' EXIT
trap 'exit 1' HUP INT TERM
"$KCADM" config credentials \
    --config "$SESSION_DIR/kcadm.config" --server http://localhost:8080 \
    --realm "$ADMIN_REALM" --user "$admin_user"

# Resolve public client IDs to internal Keycloak resource IDs.
client_uuid() {
    kc get clients -q "clientId=$1" --fields id --format csv --noquotes
}

FLEET_UUID=$(client_uuid fleet)
[ -n "$FLEET_UUID" ] || fail 'Fleet resource client does not exist.'
UUID=$(client_uuid "$CLIENT_ID")
[ -n "$UUID" ] || fail 'Macro MCP client does not exist; check the latest Fleet token azp claim.'
CLIENT="clients/$UUID"
[ "$(kc get "$CLIENT" --fields clientId --format csv --noquotes)" = "$CLIENT_ID" ] || fail 'Client ID lookup was not exact.'
[ "$(kc get "clients/$FLEET_UUID" --fields clientId --format csv --noquotes)" = fleet ] || fail 'Fleet client lookup was not exact.'

# Never grant the audience to the general Macro login client or an unrelated
# dynamically registered client. Check the actual registration first.
[ "$(kc get "$CLIENT" --fields name --format csv --noquotes)" = Macro ] || fail 'Client name is not Macro.'
[ "$(kc get "$CLIENT" --fields protocol --format csv --noquotes)" = openid-connect ] || fail 'Client is not OIDC.'
# kcadm cannot combine field filtering with compressed output. Read only
# redirectUris and join the pretty-printed lines before comparing the array.
REDIRECTS=$(kc get "$CLIENT" --fields redirectUris) || fail 'Could not read Macro MCP redirect URIs.'
compact=
while read -r line; do
    compact=$compact$line
done <<EOF
$REDIRECTS
EOF
# Match the JSON structure, then compare the URI literally (not as a regex).
case "$compact" in
    *"\"$CALLBACK\""*) ;;
    *) fail 'Client must have the expected Macro MCP callback.' ;;
esac
shape=${compact%%"\"$CALLBACK\""*}URI${compact#*"\"$CALLBACK\""}
printf '%s\n' "$shape" | grep -Eq '^\{[[:space:]]*"redirectUris"[[:space:]]*:[[:space:]]*\[[[:space:]]*URI[[:space:]]*\][[:space:]]*\}$' || fail 'Client must have only the expected Macro MCP callback.'

MAPPERS="$CLIENT/protocol-mappers/models"
# CSV output is sufficient for these scalar fields and needs no jq in the pod.
MAPPER_ROWS=$(kc get "$MAPPERS" --fields id,name --format csv --noquotes)
MAPPER_ID=
while IFS=, read -r id name; do
    if [ "$name" = "$MAPPER_NAME" ]; then
        [ -z "$MAPPER_ID" ] || fail 'Multiple matching audience mappers; resolve manually.'
        MAPPER_ID=$id
    fi
done <<EOF
$MAPPER_ROWS
EOF

if [ -n "$MAPPER_ID" ]; then
    ACTION=update
    RESOURCE="$MAPPERS/$MAPPER_ID"
else
    ACTION=create
    RESOURCE="$MAPPERS"
fi

printf 'Configuring Fleet audience for MCP client %s in realm %s\n' "$CLIENT_ID" "$REALM"
kc "$ACTION" "$RESOURCE" \
    -s "name=$MAPPER_NAME" \
    -s protocol=openid-connect \
    -s protocolMapper=oidc-audience-mapper \
    -s 'config."included.client.audience"=fleet' \
    -s 'config."access.token.claim"=true' \
    -s 'config."id.token.claim"=false' \
    -s 'config."introspection.token.claim"=true'

kc get "$MAPPERS" --fields 'id,name,protocolMapper,config(*)'
echo 'Done. Refresh or reconnect the Fleet integration in Macro and verify MCP initialization.'
KEYCLOAK_SCRIPT
)

exec kubectl -n keycloak exec -it deploy/keycloak -- \
    sh -c "$pod_script" configure-fleet-audience "${ADMIN_REALM:-master}" "$@"
