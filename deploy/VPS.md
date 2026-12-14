# Jobfinda production deployment

This setup is opt-in. Merging the workflow alone runs checks. It does not grant access or switch production.

## Before cutover

Use the Hostinger console to identify the VPS, operating system, current service manager, reverse proxy port, SQLite database and upload paths. Check disk space for builds and backups. Do not print environment files, passwords or private keys. Install Docker Engine and Compose v2.30 or later for the actual OS. The receiver expects Linux, Git, sudo, iproute2, curl and a readable GitHub main branch. It builds locally on the VPS.

## Create a dedicated key

On your trusted workstation with GitHub CLI authenticated to this repository, run the following in Bash. The private key goes directly into a GitHub secret. Only the public key should be transferred to Hostinger. Keep your regular SSH access separate.

```bash
umask 077
mkdir -p ~/.ssh
key="$HOME/.ssh/jobfinda-actions"
test ! -e "$key" && ssh-keygen -q -t ed25519 -N '' -C jobfinda-actions -f "$key" &&
  gh secret set VPS_SSH_KEY --repo francisosaji/jobfinderAI < "$key"
cat "$key.pub"
```

Set VPS_HOST and VPS_PORT as repository secrets. For VPS_KNOWN_HOSTS use the server's verified Ed25519 public host key from the trusted VPS console (/etc/ssh/ssh_host_ed25519_key.pub). Prefix the line with the VPS_HOST value for port 22 or [hostname]:port for a custom port. Verify the fingerprint through the console. Never accept an unverified network key. Configure production environment approvals and protect main. Anyone able to modify trusted deployments can change app behavior.

## Configure the receiver

From a reviewed checkout run sudo bash deploy/install-receiver.sh /path/to/jobfinda-actions.pub once. This creates a dedicated account restricted to the receiver, without Docker group membership. The receiver accepts only the current main SHA. Revoke access by removing that key from /var/lib/jobfinda-ssh/.ssh/authorized_keys and deleting VPS_SSH_KEY. Review receiver updates separately.

Create root-only /etc/jobfinda/app.env using the existing application configuration with raw unquoted values. Preserve JWT_SECRET, mail, payment, board and AI settings. Leave ATS_AUTOSUBMIT=false and the email allowlist empty during initial checks. Create root-only /etc/jobfinda/release.conf with these shell assignments, replacing example values after inspection.

```bash
DATA_ROOT=/opt/jobfinda-ai/server/data
APP_PORT=3000
APP_UID=1001
APP_GID=1001
```

Use the actual non-root data owner IDs. DATA_ROOT must be a dedicated directory containing jobfinda.db and uploads, at the same absolute path used by the current app. For an existing Docker volume, custom DB filename, symbolic links or uploads elsewhere, adapt the mounts and receiver first. Do not initialize an empty database. Verify the container user can read and write the directory. Keep secrets and backups outside the build context and app data.

## First deployment and recovery

Back up the existing database, WAL, uploads and configuration off-host. Drain traffic and stop the previous writer and any restart manager during a maintenance window. Verify no worker or old container still writes to the database. Then create /etc/jobfinda/cutover-approved as root. Set the repository variable JOBFINDA_DEPLOY_ENABLED to true and dispatch the workflow on main. Subsequent pushes to main run the same checks and deployment. Check the public homepage, login, existing records and a controlled test vacancy before enabling real submissions. A local HTTP health check alone does not verify an employer connection.

If the first deployment fails, disable the variable, stop the new service and reconcile writes before restoring the matching database and uploads and restarting the old service. Later backups are under /var/lib/jobfinda-release/backups with the previous image name. Keep these private, monitor disk space and apply a retention policy. Never restore over newer user data or automatically retry an uncertain submission.
