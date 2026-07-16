#!/usr/bin/env bash
# Create an OmniRoute "lkgp" combo for a coding agent, with Hermes as priority #1.
# Verified against OmniRoute source (bin/cli/commands/combo.mjs, src/lib/db/combos.ts).
#
# Prereqs:
#   - OmniRoute installed + running (gateway on :20128)
#   - An OpenRouter API key configured in OmniRoute (OpenRouter is an aggregator,
#     not no-auth — even the :free model needs a key: https://openrouter.ai/keys)
#   - OMNIROUTE_API_KEY exported (Dashboard -> Endpoints) if the gateway requires it
set -euo pipefail

COMBO_NAME="hermes-lkgp"
GATEWAY="http://localhost:20128"
API_KEY="${OMNIROUTE_API_KEY:-}"

# 1. Create the (empty) combo with lkgp strategy
omniroute combo create "$COMBO_NAME" --strategy lkgp

# 2. Resolve the combo id from the CLI list (JSON output)
COMBO_ID=$(omniroute combo list --json | node -e '
  let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{
    const arr=JSON.parse(d);
    const c=arr.find(x=>x.name==="'\"$COMBO_NAME\"'");
    process.stdout.write(c?c.id:"");
  });')
[ -n "$COMBO_ID" ] || { echo "ERROR: combo id not found"; exit 1; }

# 3. Add models via REST PUT /api/combos/[id]
#    (CLI `create` makes an empty combo; models are added here or in the Dashboard)
node -e '
const models=[
  {kind:"model",model:"openrouter/nousresearch/hermes-3-llama-3.1-405b:free",weight:1},
  {kind:"model",model:"opencode/north-mini-code-free",weight:1},
  {kind:"model",model:"opencode/deepseek-v4-flash-free",weight:1}
];
fetch("'"$GATEWAY"'/api/combos/'"$COMBO_ID"'",{
  method:"PUT",
  headers:{"content-type":"application/json","authorization":"Bearer '"$API_KEY"'"},
  body:JSON.stringify({models})
}).then(r=>r.json()).then(j=>console.log("models added:",JSON.stringify(j.models?.length??j))).catch(e=>{console.error("PUT failed:",e.message);process.exit(1);});
'

# 4. Activate the combo
omniroute combo switch "$COMBO_NAME"

# 5. Print Claude Code wiring (token comes from active OmniRoute context, not disk)
echo
echo "=== Point your coding agent at OmniRoute ==="
echo "Base URL : $GATEWAY/v1"
echo "Model    : $COMBO_NAME   (the combo name is the virtual model)"
echo
echo "Claude Code:"
echo "  export ANTHROPIC_BASE_URL=$GATEWAY/v1"
echo "  export ANTHROPIC_AUTH_TOKEN=\$OMNIROUTE_API_KEY"
echo "  claude"
echo
echo "Hermes Agent (~/.hermes/config.yaml):"
echo "  providers:"
echo "    omniroute:"
echo "      type: openai"
echo "      base_url: $GATEWAY/v1"
echo "      api_key: <OMNIROUTE_API_KEY>"
echo "      models: [$COMBO_NAME]"
echo "  model:"
echo "    default: omniroute/$COMBO_NAME"
echo "    provider: omniroute"
