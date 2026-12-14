#!/usr/bin/env bash
# Run from a reviewed release as root. Argument is a PUBLIC key file only.
set -euo pipefail
umask 077
[[ $EUID == 0 && $# == 1 ]]
pub=$(cat "$1")
[[ $pub =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+(\ [a-zA-Z0-9._@-]+)?$ ]]
ssh-keygen -lf "$1" >/dev/null
for program in git docker flock ss curl tar visudo sudo; do command -v "$program" >/dev/null; done
docker compose version
cd "$(dirname "$0")"
if id jobfinda-deploy >/dev/null 2>&1; then echo 'Account exists. Review it before installing.' >&2; exit 1; fi
install -d -m 0700 /var/lib/jobfinda-release
if [[ ! -d /etc/jobfinda ]]; then install -d -m 0700 /etc/jobfinda; fi
mkdir -p /usr/local/libexec
install -m 0700 receive.sh /usr/local/libexec/jobfinda-release
install -m 0600 production.yml /etc/jobfinda/production.yml
useradd --system --home-dir /var/lib/jobfinda-ssh --shell /bin/sh jobfinda-deploy
install -d -o root -g root -m 0755 /var/lib/jobfinda-ssh /var/lib/jobfinda-ssh/.ssh
printf 'restrict,command="/usr/bin/sudo -n /usr/local/libexec/jobfinda-release \\"$SSH_ORIGINAL_COMMAND\\"" %s\n' "$pub" > /var/lib/jobfinda-ssh/.ssh/authorized_keys
chmod 0644 /var/lib/jobfinda-ssh/.ssh/authorized_keys
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
echo 'jobfinda-deploy ALL=(root) NOPASSWD: /usr/local/libexec/jobfinda-release' > "$tmp"
visudo -cf "$tmp"
install -m 0440 "$tmp" /etc/sudoers.d/jobfinda-deploy
echo 'Deployment account installed. Existing app and services have not been changed.'
