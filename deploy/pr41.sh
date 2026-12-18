#!/usr/bin/env bash
# Paste this whole block in the Hostinger root terminal when no applications are active.

set -Eeuo pipefail
umask 077
cd /etc/jobfinda
exec 9>/run/lock/jobfinda-release.lock
flock -n 9
tested=ad2be9d733426252f9c8644ec616dc339cac2a7a
app=/home/jobfinda/htdocs/jobfinda.app
data=$app/server/data
container=jobfinda-release-app-1
gitapp() { sudo -u jobfinda git -C "$app" "$@"; }
compose() { docker compose --env-file release.conf -p jobfinda-release -f production.yml "$@"; }
health() { curl -fsS --max-time 12 "$1/api/health" | python3 -c 'import json,sys; d=json.load(sys.stdin);sys.exit(0 if d.get("ok") is True and d.get("service")=="jobfinda-ai" else 1)'; }
gitapp fetch origin main
new=$(gitapp rev-parse FETCH_HEAD)
[[ $new == baac030b84bf90edad3aaf527793224d7149fa46 ]] || { echo "Main changed. Stop for review."; exit 1; }
gitapp fetch origin refs/pull/41/head
[[ $(gitapp rev-parse "$new^{tree}") == $(gitapp rev-parse "$tested^{tree}") ]] || { echo "Main differs from tested PR. No deployment."; exit 1; }
old=$(docker inspect -f '{{.Config.Image}}' "$container")
[[ $old =~ ^jobfinda-release:[0-9a-f]{40}$ ]]
old=${old#*:}
if [[ $old == "$new" ]]; then health https://jobfinda.app; echo "Already running $new"; exit 0; fi
gitapp merge-base --is-ancestor "$old" "$new"
[[ -s $data/jobfinda.db && -d $data/uploads && -s app.env ]]
docker image inspect "jobfinda-release:$old" >/dev/null
export RELEASE="$new"
compose config --format json | python3 -c 'import json,sys,os
a=json.load(sys.stdin)["services"]["app"]
d=sys.argv[1]
assert a["image"]=="jobfinda-release:"+os.environ["RELEASE"]
assert a["environment"]["DATABASE_PATH"]==d+"/jobfinda.db"
assert any(v.get("source")==d==v["target"] for v in a["volumes"])' "$data"
health http://127.0.0.1:3001
gitapp archive "$new" | docker build --build-arg GIT_COMMIT="$new" -f deploy/Dockerfile -t "jobfinda-release:$new" -
docker run --rm --network none --entrypoint node "jobfinda-release:$new" server/scripts/staging-auto-apply-test.js
docker run --rm --network none --entrypoint node "jobfinda-release:$new" --test server/test/browser-review.test.js server/test/history.test.js server/test/reuse.test.js server/test/contact-isolation.test.js
docker run --rm --network none --entrypoint node "jobfinda-release:$new" --test --test-name-pattern="SimplyHired draft" server/test/patch-dec17.test.js
mkdir -p /root/jobfinda-backups
backup=$(mktemp -d /root/jobfinda-backups/pr41-XXXXXXXX)
cp release.conf production.yml app.env "$backup/"
echo "Backup: $backup"
recover() {
  trap - ERR INT TERM
  echo "Deployment interrupted. Restoring previous image."
  export RELEASE="$old"
  cp "$backup/release.conf" release.conf
  compose up -d --wait --wait-timeout 100 app
  health http://127.0.0.1:3001
  echo "Previous version restored. Database backup retained."
  exit 1
}
docker logs --since 10m "$container" >"$backup/recent.log" 2>&1
if grep -E 'stage=(live_session|live_input|submit|browser_launch)' "$backup/recent.log" >/dev/null; then echo "Recent application activity. Stop for review."; exit 1; fi
rm -f "$backup/recent.log"
trap recover ERR INT TERM
compose stop app
tar -C "$data" -czf "$backup/data.tar.gz" .
tar -tzf "$backup/data.tar.gz" >/dev/null
compose up -d --wait --wait-timeout 120 app
test "$(docker inspect -f '{{.Config.Image}}' "$container")" = "jobfinda-release:$new"
health http://127.0.0.1:3001
health https://jobfinda.app
  curl -fsS --max-time 20 http://127.0.0.1:3001/api/health | python3 -c 'import json,sys; a=json.load(sys.stdin)["ats"]; assert all(a.get(k) is True for k in ("stagingVerified","autosubmitReady","autosubmitEnabled")), "Auto-submit disabled or unavailable"'
curl -fsS --max-time 15 https://jobfinda.app/api/version | python3 -c 'import sys,json;assert json.load(sys.stdin)["commit"]==sys.argv[1]' "$new"
sed -i '/^RELEASE=/d' release.conf
printf '\nRELEASE=%s\n' "$new" >>release.conf
trap - ERR INT TERM
echo "PR 41 running: $new. Local and public health passed."
