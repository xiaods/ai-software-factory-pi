#!/usr/bin/env bash
# Intake for the factory: turns GitHub issues into tickets and runs them.
#
# Label an issue `factory` and this script, running on your machine, picks it
# up, files it as a ticket, runs the line on it with pi in headless mode, and
# comments the outcome back on the issue.
#
# Run it from the root of the repository the factory works on. The script
# lives in the factory package; /skill:factory-init prints its path.
#
#   <package>/scripts/listen-issues.sh            # poll every 60s
#   POLL_SECONDS=30 <package>/scripts/listen-issues.sh
#   <package>/scripts/listen-issues.sh --once     # one pass, then exit
#
# The headless runs need the factory package installed for this repository
# (pi install <package>), so its skills are visible to the headless process.
#
# Needs: gh (logged in), jq, pi, node 22.18+. Runs on your plan like any other session.
set -euo pipefail

LABEL="${FACTORY_LABEL:-factory}"
PICKED="${LABEL}:picked"
POLL_SECONDS="${POLL_SECONDS:-60}"
ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# The CLI records its own command in factory/config.json under `cli`; the
# listener always knows the package path, so use it directly.
cli() { node --no-warnings=ExperimentalWarning "$HERE/../scripts/cli.ts" "$@"; }

for bin in gh jq pi; do
  command -v "$bin" >/dev/null || { echo "listen-issues: '$bin' is not installed" >&2; exit 1; }
done

# Make sure the labels exist so the first `gh issue edit` doesn't fail.
gh label create "$LABEL" --color 5319e7 --description "Send this issue to the AI software factory" 2>/dev/null || true
gh label create "$PICKED" --color c5def5 --description "The factory has picked this issue up" 2>/dev/null || true

process_issue() {
  local number="$1" title="$2" body="$3" url="$4"

  if ! cli preflight >/dev/null; then
    echo "listen-issues: main checkout not ready, skipping #$number for now" >&2
    return
  fi

  local body_file id
  body_file=$(mktemp)
  printf '%s\n\nGitHub issue: %s\n' "$body" "$url" >"$body_file"
  id=$(cli add --title "$title" --body-file "$body_file" --source "github#$number")
  rm -f "$body_file"
  cli commit-ledger "factory: intake github #$number as $id" >/dev/null

  gh issue edit "$number" --add-label "$PICKED" >/dev/null
  gh issue comment "$number" --body "Picked up by the factory as \`$id\`. Running the line now." >/dev/null
  echo "listen-issues: #$number -> $id, running the line"

  # Headless pi runs the same /skill:factory-run you run by hand. `-a` trusts
  # this repository's project-local resources for the run, so the headless
  # process loads the factory package without an interactive prompt.
  pi -a --mode json "/skill:factory-run $id" >"factory/runs/$id.pi.jsonl" 2>/dev/null || true

  local status
  status=$(cli show "$id" | sed -n 's/^status: //p' | head -n1)
  cli commit-ledger "factory: $id finished as $status" >/dev/null

  local summary="The factory finished \`$id\` with status **$status**."
  case "$status" in
    merged) summary+=" The change is merged into the default branch locally." ;;
    needs-human) summary+=" It needs a person: run \`/skill:factory-board\` to see why, then \`/skill:factory-approve $id\` or \`/skill:factory-reject $id <reason>\`." ;;
  esac
  gh issue comment "$number" --body "$summary" >/dev/null
  echo "listen-issues: $id -> $status"
}

while true; do
  issues=$(gh issue list --label "$LABEL" --state open --json number,title,body,url,labels --limit 20 |
    jq -c --arg picked "$PICKED" '[.[] | select(all(.labels[]; .name != $picked))]')

  count=$(jq 'length' <<<"$issues")
  for ((i = 0; i < count; i++)); do
    process_issue \
      "$(jq -r ".[$i].number" <<<"$issues")" \
      "$(jq -r ".[$i].title" <<<"$issues")" \
      "$(jq -r ".[$i].body" <<<"$issues")" \
      "$(jq -r ".[$i].url" <<<"$issues")"
  done

  [[ "${1:-}" == "--once" ]] && break
  sleep "$POLL_SECONDS"
done
