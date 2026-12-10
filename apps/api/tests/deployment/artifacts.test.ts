import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { runProductionShowcase } from '../../src/modules/database/run-production-showcase.js';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

test('checked-in system services run API and Web as a restricted non-root account', async () => {
  const api = await fs.readFile(path.join(repositoryRoot, 'deploy/systemd/elsadat-api.service'), 'utf8');
  const web = await fs.readFile(path.join(repositoryRoot, 'deploy/systemd/elsadat-web.service'), 'utf8');
  for (const unit of [api, web]) {
    assert.match(unit, /User=elsadat/);
    assert.match(unit, /EnvironmentFile=\/etc\/elsadatrealestate\/production\.env/);
    assert.match(unit, /NoNewPrivileges=true/);
    assert.match(unit, /ProtectSystem=strict/);
    assert.doesNotMatch(unit, /AUTH_ACCESS_TOKEN_SECRET\s*=/);
  }
  assert.match(api, /ExecStart=\/usr\/bin\/node apps\/api\/dist\/server\.js/);
  assert.match(web, /ExecStart=\/usr\/bin\/node apps\/web\/server\.mjs --mode production/);
});

test('native MongoDB and Nginx artifacts use loopback boundaries and an authenticated replica set', async () => {
  const mongo = await fs.readFile(path.join(repositoryRoot, 'deploy/mongodb/mongod-production.conf'), 'utf8');
  const nginx = await fs.readFile(path.join(repositoryRoot, 'deploy/nginx/elsadatrealestate.conf'), 'utf8');
  assert.match(mongo, /bindIp: 127\.0\.0\.1/);
  assert.match(mongo, /replSetName: rs0/);
  assert.match(mongo, /authorization: enabled/);
  assert.match(nginx, /proxy_pass http:\/\/127\.0\.0\.1:3000;/);
  assert.match(nginx, /proxy_pass http:\/\/127\.0\.0\.1:4173;/);
  assert.doesNotMatch(nginx, /PRIVATE_DOWNLOAD_SIGNING_SECRET|SMTP_PASSWORD/);
});

test('native Nginx access logs omit signed download queries and referrers on every listener', async () => {
  for (const [template, listeners] of [['elsadatrealestate.conf', 3], ['elsadatrealestate-http.conf', 1]] as const) {
    const nginx = await fs.readFile(path.join(repositoryRoot, 'deploy/nginx', template), 'utf8');
    const format = /^log_format elsadat_path_only\s+([\s\S]+?);/mu.exec(nginx)?.[1];
    assert.ok(format);
    assert.match(format, /\$request_method \$uri \$server_protocol/);
    assert.doesNotMatch(format, /\$(?:request\b|request_uri\b|args\b|arg_\w+|query_string\b|http_referer\b)/);
    assert.equal([...nginx.matchAll(/^\s+access_log \/var\/log\/nginx\/access\.log elsadat_path_only;$/gmu)].length, listeners);
  }
});

test('real launch is backup-gated and preview demo installation is explicitly guarded', async () => {
  const manage = await fs.readFile(path.join(repositoryRoot, 'deploy/native/manage-production.sh'), 'utf8');
  const legacyDemo = await fs.readFile(path.join(repositoryRoot, 'deploy/native/update-and-install-demo.sh'), 'utf8');
  const privatePurge = await fs.readFile(path.join(repositoryRoot, 'deploy/native/purge-private-files.sh'), 'utf8');
  assert.match(manage, /<demo\|update\|empty\|launch>/);
  assert.match(manage, /production:launch:plan/);
  assert.match(manage, /production:launch:purge/);
  assert.match(manage, /NATIVE_BACKUP_OK path=/);
  assert.match(manage, /PRODUCTION_DEMO_CONFIRM=INSTALL_FULL_LOCAL_DEMO/);
  assert.match(manage, /production:demo:seed/);
  assert.ok(manage.indexOf('PRODUCTION_LAUNCH_CONFIRMATION_REQUIRED') < manage.indexOf('git -C'));
  await assert.rejects(runProductionShowcase(), /PRODUCTION_SHOWCASE_DISABLED/);
  const packageFile = JSON.parse(await fs.readFile(path.join(repositoryRoot, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  assert.equal(packageFile.scripts['production:demo:seed'], 'node apps/api/dist/modules/database/run-production-demo.js install');
  assert.match(legacyDemo, /manage-production\.sh" demo/);
  assert.match(privatePurge, /sha256sum --check --status SHA256SUMS/);
  assert.match(privatePurge, /resolved_private.*\/var\/lib\/elsadatrealestate\/private/);
});
