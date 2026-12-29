param(
  [Parameter(Mandatory = $true)][string]$OldInstaller,
  [Parameter(Mandatory = $true)][string]$NewInstaller,
  [string]$OldVersion = "1.6.0",
  [string]$NewVersion = "2.0.0",
  [string]$DataDir = "D:\project\atlesgit\.tmp\upgrade-data"
)
# Verifies an in-place upgrade preserves profile data. Pass local paths to an
# earlier release and the new release; old local installer builds were
# deleted. Keeps profiles, preferences, AI/model provider configuration, feature
# routing, provider configs, encrypted credential rows, known repos and custom
# locale files. Uses an isolated data directory for the app and checks that the
# real default app-data folder is untouched.
$ErrorActionPreference = "Stop"
function Stop-Atlas {
  Get-Process atlasgit -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 600
}
function Get-InstalledVersion {
  $exe = Join-Path $env:LOCALAPPDATA "atlasgit\atlasgit.exe"
  if (Test-Path $exe) { return (Get-Item $exe).VersionInfo.ProductVersion.Trim() }
  return ""
}
function Get-DefaultDataFingerprint {
  $root = Join-Path $env:APPDATA "dev.atlasgit.desktop"
  if (-not (Test-Path $root)) { return "absent" }
  $files = Get-ChildItem $root -File -Force | Where-Object { $_.Name -like "atlasgit.db*" } | Sort-Object Name
  $parts = @()
  foreach ($f in $files) { $parts += ($f.Name + "=" + (Get-FileHash $f.FullName -Algorithm SHA256).Hash + ":" + $f.Length) }
  return ($parts -join "|")
}
$pythonSeed = @'
import json, os, sqlite3, time
db = os.environ["UPGRADE_DB"]
provider_id = "ai:provider:upgrade-test"
conn = sqlite3.connect(db)
pid = conn.execute("SELECT value FROM meta WHERE key='activeProfileId'").fetchone()[0]
raw = conn.execute("SELECT data FROM preferences WHERE profile_id=?", (pid,)).fetchone()[0]
prefs = json.loads(raw)
prefs["theme"] = "light"
prefs["ai"]["enabled"] = True
prefs["ai"]["activeProviderId"] = provider_id
prefs["ai"]["featureProviders"] = {"explain": provider_id}
provider = {
    "id": provider_id, "name": "Upgrade Provider", "kind": "openai-compatible",
    "baseUrl": "https://api.example.test/v1", "model": "model-upgrade-x",
    "category": "custom", "hasKey": True, "keyHint": "sk-u...2345"
}
now = int(time.time() * 1000)
conn.execute("INSERT OR REPLACE INTO preferences (profile_id, data) VALUES (?, ?)", (pid, json.dumps(prefs)))
conn.execute("INSERT OR REPLACE INTO ai_providers (id, data) VALUES (?, ?)", (provider_id, json.dumps(provider)))
conn.execute("INSERT OR REPLACE INTO provider_configs (id, data) VALUES (?, ?)", ("github", json.dumps({"id": "github", "connected": True, "login": "upgrade-tester"})))
conn.execute("INSERT OR REPLACE INTO credentials (id, cipher, hint, updated_at) VALUES (?, ?, ?, ?)", (provider_id + ":key", b"encrypted-token-bytes", "sk-u...2345", now))
conn.execute("INSERT OR REPLACE INTO known_repos (path, data) VALUES (?, ?)", ("C:/upgrade/test-repo", json.dumps({"path": "C:/upgrade/test-repo", "name": "test-repo", "bookmark": True, "lastOpenedAt": now})))
conn.commit()
try:
    conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
except Exception:
    pass
conn.close()
print("seeded profile", pid)
'@
$pythonDump = @'
import json, os, sqlite3
db = os.environ["UPGRADE_DB"]
conn = sqlite3.connect(db)
def one(sql, args=()):
    row = conn.execute(sql, args).fetchone()
    return row[0] if row else None
pid = one("SELECT value FROM meta WHERE key='activeProfileId'")
prefs = json.loads(one("SELECT data FROM preferences WHERE profile_id=?", (pid,)) or "{}")
out = {
    "profileId": pid,
    "theme": prefs.get("theme"),
    "ai": prefs.get("ai"),
    "provider": json.loads(one("SELECT data FROM ai_providers WHERE id=?", ("ai:provider:upgrade-test",)) or "null"),
    "providerConfig": json.loads(one("SELECT data FROM provider_configs WHERE id=?", ("github",)) or "null"),
    "credentialHex": one("SELECT hex(cipher) FROM credentials WHERE id=?", ("ai:provider:upgrade-test:key",)),
    "credentialHint": one("SELECT hint FROM credentials WHERE id=?", ("ai:provider:upgrade-test:key",)),
    "knownRepo": json.loads(one("SELECT data FROM known_repos WHERE path=?", ("C:/upgrade/test-repo",)) or "null"),
    "appVersion": one("SELECT value FROM meta WHERE key='appVersion'"),
}
print(json.dumps(out, sort_keys=True))
conn.close()
'@

$defaultBefore = Get-DefaultDataFingerprint
Stop-Atlas

Write-Output "== install $OldVersion =="
$p = Start-Process -FilePath $OldInstaller -ArgumentList "/S" -PassThru -Wait
Start-Sleep -Seconds 1
$vOld = Get-InstalledVersion
Write-Output ("install $OldVersion exit={0} installedVersion={1}" -f $p.ExitCode, $vOld)
if ($vOld -ne "$OldVersion") { throw "Expected installed 1.6.0, got $vOld" }

Write-Output "== seed isolated user data through $OldVersion =="
if (Test-Path $DataDir) { Remove-Item -Recurse -Force $DataDir }
New-Item -ItemType Directory -Force $DataDir | Out-Null
$exe = Join-Path $env:LOCALAPPDATA "atlasgit\atlasgit.exe"
$env:ATLAS_DATA_DIR = $DataDir
$appOld = Start-Process -FilePath $exe -PassThru
$db = Join-Path $DataDir "atlasgit.db"
for ($i = 0; $i -lt 60; $i++) { Start-Sleep -Milliseconds 500; if (Test-Path $db) { break } }
Start-Sleep -Seconds 2
Stop-Atlas
if (-not (Test-Path $db)) { throw "1.6.0 did not create atlasgit.db" }
$env:UPGRADE_DB = $db
$pythonSeed | python -
$marker = Join-Path $DataDir "locales\upgrade-marker.json"
Set-Content -Path $marker -Value '{"code":"xx","name":"Upgrade Test","translations":{"Hello":"Hi"}}'
$beforeJson = ($pythonDump | python -) -join ""
$before = $beforeJson | ConvertFrom-Json
Write-Output ("before upgrade: provider={0} model={1} ai.enabled={2} cred={3}" -f $before.provider.id, $before.provider.model, $before.ai.enabled, $before.credentialHint)

Write-Output "== upgrade $OldVersion -> $NewVersion (silent /S /UPDATE) =="
$p2 = Start-Process -FilePath $NewInstaller -ArgumentList "/S /UPDATE" -PassThru -Wait
Start-Sleep -Seconds 1
$vNew = Get-InstalledVersion
$reg = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.DisplayName -eq 'atlasgit' } | Select-Object -First 1
Write-Output ("upgrade exit={0} installedVersion={1} registryVersion={2}" -f $p2.ExitCode, $vNew, $reg.DisplayVersion)
if ($p2.ExitCode -ne 0) { throw "Upgrade installer exited with $($p2.ExitCode)" }
if ($vNew -ne "$NewVersion") { throw "Expected installed 1.7.0, got $vNew" }

Write-Output "== launch $NewVersion with existing data dir =="
$appNew = Start-Process -FilePath $exe -PassThru
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 500
  $env:UPGRADE_DB = $db
  $ver = (($pythonDump | python -) -join "" | ConvertFrom-Json).appVersion
  if ($ver -eq "$NewVersion") { break }
}
Start-Sleep -Seconds 1
Stop-Atlas
$afterJson = ($pythonDump | python -) -join ""
$after = $afterJson | ConvertFrom-Json
$backup = Join-Path $DataDir "atlasgit-pre-upgrade.db"
$backupHasProvider = $false
if (Test-Path $backup) {
  $env:UPGRADE_BACKUP = $backup
  $backupCode = @'
import os, sqlite3
conn = sqlite3.connect(os.environ["UPGRADE_BACKUP"])
n = conn.execute("SELECT COUNT(*) FROM ai_providers WHERE id=?", ("ai:provider:upgrade-test",)).fetchone()[0]
print(n)
conn.close()
'@
  $backupHasProvider = (($backupCode | python -) -join "").Trim() -eq "1"
}
$defaultAfter = Get-DefaultDataFingerprint

Write-Output ("after upgrade: provider={0} model={1} ai.enabled={2} active={3} explainRoute={4} cred={5} appVersion={6}" -f `
  $after.provider.id, $after.provider.model, $after.ai.enabled, $after.ai.activeProviderId, $after.ai.featureProviders.explain, $after.credentialHint, $after.appVersion)
Write-Output ("pre-upgrade backup exists={0} hasProvider={1}" -f (Test-Path $backup), $backupHasProvider)
Write-Output ("custom locale marker preserved={0}" -f (Test-Path $marker))
Write-Output ("default app-data folder unchanged={0}" -f ($defaultBefore -eq $defaultAfter))

$checks = @(
  ($after.provider.id -eq "ai:provider:upgrade-test"),
  ($after.provider.model -eq "model-upgrade-x"),
  ($after.provider.baseUrl -eq "https://api.example.test/v1"),
  ($after.ai.enabled -eq $true),
  ($after.ai.activeProviderId -eq "ai:provider:upgrade-test"),
  ($after.ai.featureProviders.explain -eq "ai:provider:upgrade-test"),
  ($after.theme -eq "light"),
  ($after.credentialHex -eq $before.credentialHex),
  ($after.credentialHint -eq "sk-u...2345"),
  ($after.providerConfig.connected -eq $true),
  ($after.knownRepo.name -eq "test-repo"),
  ($after.appVersion -eq "$NewVersion"),
  (Test-Path $backup),
  $backupHasProvider,
  (Test-Path $marker),
  ($defaultBefore -eq $defaultAfter)
)
if ($checks -contains $false) { throw "Upgrade data-preservation check failed" }
Write-Output "UPGRADE DATA PRESERVATION: PASS"
