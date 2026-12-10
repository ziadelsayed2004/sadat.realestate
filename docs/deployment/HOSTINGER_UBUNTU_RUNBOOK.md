# Hostinger Ubuntu VPS native runbook

> This is a single-VPS deployment candidate. Private files are stored outside the public web root and scanned by ClamAV. Project Owner and Security approval of this boundary, plus an encrypted off-server restore drill, is still required before a Production-ready claim.

## 1. DNS and Hostinger email

Create `info@elsadatrealestate.com` in hPanel. Copy current SPF, DKIM, and DMARC values from Hostinger; do not invent DNS records. Point the apex and `www` records to the VPS public IP.

SMTP profile:

- Host: `smtp.hostinger.com`
- Port 465 with implicit TLS
- Fallback: port 587 with STARTTLS
- Username: `info@elsadatrealestate.com`
- Password: stored only in `/etc/elsadatrealestate/production.env`

## 2. Host security

Use a non-root sudo operator and SSH keys. Apply Ubuntu security updates, configure time synchronization and Hostinger snapshots, then allow only SSH, HTTP, and HTTPS through provider firewall and UFW. Never expose ports 27017, 3310, 3000, or 4173.

## 3. Install native services

Upload a reviewed source release to a staging directory, then run:

```bash
sudo bash deploy/native/install-ubuntu.sh
```

This deployment requires Ubuntu 24.04 LTS (recommended) or 22.04 LTS. Do not use
Ubuntu 26.04/Resolute: MongoDB Community does not support it and MongoDB 8.0 refuses
to start on its Linux 6.19+ kernel.

If an earlier run stopped after `NO_PUBKEY 41DE058A4E7DCA05`, do not continue with
the remaining commands from that same paste. Pull the latest release and rerun the
installer; it removes only the stale MongoDB source, rebuilds its key with `_apt`
readable permissions, and requires Node.js 24 before installing MongoDB.

```bash
cd /root/sadat-release
git pull --ff-only origin main
sudo bash deploy/native/install-ubuntu.sh
```

This installs Node.js when required, Nginx, Certbot, MongoDB Community, database tools, ClamAV, rsync, timers, and restricted service definitions. It creates the `elsadat` application account and application directories.

Generate the protected environment:

```bash
npm run production:prepare
sudo install -o root -g elsadat -m 0640 .env.production /etc/elsadatrealestate/production.env
sudoedit /etc/elsadatrealestate/production.env
PRODUCTION_ENV_FILE=/etc/elsadatrealestate/production.env \
  node scripts/production-preflight.mjs
```

Replace `SMTP_PASSWORD` with the actual mailbox password. Keep it quoted if it contains shell-sensitive characters. Do not print or paste it into source, tickets, Agent Pack, or chat.

## 4. MongoDB and ClamAV

Initialize the loopback authenticated replica set once:

```bash
sudo PRODUCTION_ENV_FILE=/etc/elsadatrealestate/production.env bash deploy/native/configure-mongodb.sh
sudo systemctl status mongod clamav-daemon clamav-freshclam --no-pager
sudo ufw --force enable
```

Confirm MongoDB reports PRIMARY state and ClamAV is listening only on `127.0.0.1:3310`. Run an isolated EICAR test and confirm the application fails closed on infected uploads before accepting the scanner boundary.

## 5. Deploy the application

The operator clone under `/root` is intentionally not readable by `elsadat`. Stage
only the reviewed deployment scripts outside `/root`, then let the service account
clone the pushed GitHub ref and run the release gate:

```bash
sudo rsync -a --delete --exclude='.env*' --exclude='.git' \
  /root/sadat-release/ /opt/elsadatrealestate/staging/reviewed-source/
sudo chown -R elsadat:elsadat /opt/elsadatrealestate/staging/reviewed-source
sudo -u elsadat env RELEASE_REF=main \
  bash /opt/elsadatrealestate/staging/reviewed-source/deploy/native/deploy-from-github.sh
sudo systemctl enable --now elsadat-api.service elsadat-web.service
sudo systemctl enable --now elsadat-backup.timer elsadat-healthcheck.timer
```

For a deployment from an already staged source tree, the release command is:

```bash
sudo -u elsadat bash \
  /opt/elsadatrealestate/staging/reviewed-source/deploy/native/deploy-release.sh \
  /opt/elsadatrealestate/staging/reviewed-source
```

Repeat the GitHub command for later releases. Private repositories require a
read-only deploy key; never place a GitHub token in the repository URL or shell
history. The `install-ubuntu.sh` step creates the staging directory used by the
GitHub wrapper.

The deploy script installs locked dependencies, runs typecheck/lint/tests/build/native configuration checks, switches an atomic release symlink, restarts API/Web, waits for loopback readiness, and restores the previous release if readiness fails. Public HTTPS smoke is intentionally deferred until the certificate exists. On later releases, pass `EXTERNAL_SMOKE_BASE_URL=https://elsadatrealestate.com` to include it in the deploy gate.

Inspect:

```bash
sudo systemctl status elsadat-api elsadat-web --no-pager
sudo journalctl -u elsadat-api -u elsadat-web -n 200 --no-pager
curl -fsS http://127.0.0.1:3000/ready
curl -fsS http://127.0.0.1:4173/health
sudo systemctl start elsadat-healthcheck.service
```

## 6. HTTPS and Nginx

Before certificate creation, confirm port 80 and DNS reach the VPS. Then:

```bash
sudo bash deploy/native/enable-https.sh
sudo nginx -t
curl -fsSIL https://elsadatrealestate.com/
SMOKE_BASE_URL=https://elsadatrealestate.com npm run production:smoke
```

The final Nginx configuration redirects `www`, keeps `/api/v1` unchanged, and proxies only to loopback API/Web processes.

The HTTPS template logs request paths without query strings or referrers to keep signed document links out of the access log. The application update leaves the installed Nginx site file in place. On a server using the repository's HTTPS template, run this from the updated checkout to activate the logging change. If the site file has custom directives, merge the template's logging directives into that file before validating and reloading.

```bash
sudo bash <<'NGINX_UPDATE'
set -euo pipefail
site=/etc/nginx/sites-available/elsadatrealestate.conf
backup=$(mktemp)
cp --preserve=mode,ownership "$site" "$backup"
if ! install -m 0644 deploy/nginx/elsadatrealestate.conf "$site" ||
   ! nginx -t || ! systemctl reload nginx; then
    cp --preserve=mode,ownership "$backup" "$site"
    rm -f -- "$backup"
    exit 1
fi
rm -f -- "$backup"
NGINX_UPDATE
```

## 7. SMTP and real OTP

Load the environment without echoing it:

```bash
set -a
source /etc/elsadatrealestate/production.env
set +a
npm run smtp:check
SMTP_SMOKE_RECIPIENT=info@elsadatrealestate.com SMTP_SMOKE_CONFIRM=SEND_TEST_EMAIL npm run smtp:smoke
unset SMTP_PASSWORD SMTP_SMOKE_RECIPIENT SMTP_SMOKE_CONFIRM
```

Perform an isolated Seeker registration, retrieve the delivered OTP, verify it once, prove replay and wrong-code failure, then restrict/delete the test account through the approved Admin flow.

## 8. First Super Admin

Deploy the current release first, then run the guarded interactive helper once:

```bash
sudo bash /opt/elsadatrealestate/current/deploy/native/bootstrap-super-admin.sh
```

The helper prompts for the email and asks for the password twice without echoing it.
Use a unique password of 8-128 characters containing uppercase, lowercase, a number,
and a symbol. It is hashed with Argon2id and is never written to the environment file,
Git, a temporary file, or shell history. Log in at
`https://elsadatrealestate.com/auth/login?lang=ar`; the resulting bootstrap identity
is authorized as a Super Admin without a separate role assignment.

The bootstrap is one-time and fail-closed. `ADMIN_BOOTSTRAP_ALREADY_COMPLETED` means
the original Super Admin remains unchanged and the newly entered password was not
saved. `ADMINISTRATOR_ALREADY_EXISTS` means a non-demo administrator exists without
the bootstrap guard and requires database investigation instead of bypassing it.
Legacy synthetic administrators do not block the first real Super Admin, and
`manage-production.sh empty` will not delete the real bootstrap account. Before the
real launch, `manage-production.sh demo` deploys the release and adds only missing
synthetic preview seed steps. It does not delete or replace real records, and repeated
runs skip seed steps already recorded in the demo ledger.

## 9. Backup, restore, and monitoring

The daily timer writes checksummed MongoDB and private-file archives under `/var/backups/elsadatrealestate`. Configure an encrypted off-server copy; a VPS-local archive or provider snapshot is not enough.

```bash
sudo systemctl start elsadat-backup.service
sudo -i
set -a
source /etc/elsadatrealestate/production.env
set +a
RESTORE_TARGET_DATABASE=sadat_restore_verify \
  /opt/elsadatrealestate/current/deploy/native/restore.sh \
  /var/backups/elsadatrealestate/20260825T120000Z
exit
```

Replace the example timestamp with an existing backup directory. Always restore to an isolated verification database first; replacing `sadat` additionally requires `RESTORE_CONFIRM=REPLACE_PRODUCTION`.

Monitor uptime, `/ready`, certificate renewal, disk/RAM/CPU, MongoDB state, ClamAV signatures, backup age, and off-server copy success. Record a successful isolated restore before DNS cutover.

## 10. Real production launch

When preview is complete and the real bootstrap Super Admin is verified, run the one-time
guarded launch with its normalized email:

```bash
cd /root/sadat-release
git pull --ff-only origin main
sudo env KEEP_ADMIN_EMAIL='admin@example.com' \
  bash /root/sadat-release/deploy/native/manage-production.sh launch
```

The command deploys first, stops application writers, creates and verifies a checksummed
database/private-file backup, prints the deletion plan, preserves only the bootstrap Super
Admin identity and the migration ledger, purges private uploads, restarts services, and runs
health checks. It fails closed before mutation if any identity or backup invariant is missing.
Use `manage-production.sh update` for every later release. See the Arabic operational runbook
at `docs/deployment/REAL_PRODUCTION_LAUNCH_AR.md`.
