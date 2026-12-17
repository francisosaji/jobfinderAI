#!/usr/bin/env bash
# Installed outside the checkout. Only the root-owned receiver can use Docker.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[[ $# == 1 && $1 =~ ^deploy\ ([a-f0-9]{40})$ ]] || { echo 'Expected deploy and a commit SHA' >&2; exit 64; }
export RELEASE=${BASH_REMATCH[1]}
base=/var/lib/jobfinda-release
cd "$base"
exec 9>deploy.lock
flock -n 9 || exit 75
# Root-owned file, never writable from the app or checked out from Git.
source /etc/jobfinda/release.conf
export DATA_ROOT APP_PORT APP_UID APP_GID
[[ $DATA_ROOT =~ ^/(opt|srv|home|var/lib)/[A-Za-z0-9_./-]+$ && $(realpath -e "$DATA_ROOT") == "$DATA_ROOT" ]]
[[ "$DATA_ROOT/" != "$base/"* && "$base/" != "$DATA_ROOT/"* ]]
[[ $APP_PORT =~ ^[0-9]{2,5}$ && $APP_UID =~ ^[1-9][0-9]*$ && $APP_GID =~ ^[1-9][0-9]*$ ]]
[[ -s /etc/jobfinda/app.env && -s "$DATA_ROOT/jobfinda.db" && -d "$DATA_ROOT/uploads" ]]
[[ $(stat -c %u "$DATA_ROOT/jobfinda.db") == "$APP_UID" ]]
[[ -f /etc/jobfinda/cutover-approved ]] || { echo 'Existing deployment must be reconciled first'; exit 1; }
compose=(docker compose --project-name jobfinda-release -f /etc/jobfinda/production.yml)
"${compose[@]}" config --quiet
work=$(mktemp -d "$base/build.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
repo=https://github.com/francisosaji/jobfinderAI.git
git clone --quiet --depth 1 --branch main "$repo" "$work"
[[ $(git -C "$work" rev-parse HEAD) == "$RELEASE" ]] || { echo 'Superseded release'; exit 1; }
docker build --pull --build-arg GIT_COMMIT=$RELEASE --label "org.opencontainers.image.revision=$RELEASE" -f "$work/deploy/Dockerfile" -t "jobfinda-release:$RELEASE" "$work"
[[ $(git ls-remote "$repo" refs/heads/main | cut -f1) == "$RELEASE" ]] || exit 1
prev=$("${compose[@]}" ps -q app)
if [[ -z $prev ]]; then
  listeners=$(ss -H -ltn "sport = :$APP_PORT")
  [[ -z $listeners ]] || { echo 'Existing service owns target port'; exit 1; }
fi
backup="$base/backups/$(date -u +%Y%m%dT%H%M%SZ)-$RELEASE"
mkdir -p "$backup"
if [[ -n $prev ]]; then
  docker inspect --format '{{.Config.Image}}' "$prev" > "$backup/previous-image"
  "${compose[@]}" stop app
fi
# If the backup fails, the database is untouched and the old app can restart.
if ! tar -C "$DATA_ROOT" -czf "$backup/data.tar.gz" . || ! tar -tzf "$backup/data.tar.gz" >/dev/null; then
  if [[ -n $prev ]]; then docker start "$prev"; fi
  exit 1
fi
# Fail closed after migration. Never replace a potentially changed DB automatically.
if ! "${compose[@]}" up -d --wait --wait-timeout 150 --no-build app ||
   ! curl -fsS --max-time 10 "http://127.0.0.1:$APP_PORT/api/health" | grep -q jobfinda-ai; then
  echo "Deployment failed. Reconcile data before rollback using $backup" >&2
  exit 1
fi
printf '%s\n' "$RELEASE" > current
echo "Healthy Jobfinda release $RELEASE"
