param(
  [string]$Installer = "D:\project\atlesgit\release\atlasgit_2.0.0_x64-setup.exe",
  [string]$Repo = "D:\project\atlesgit\.tmp\smoke-repo",
  [string]$DataDir = "D:\project\atlesgit\.tmp\installed-data"
)
# Silent install → verify files/shortcuts/registry → installed-exe WebView2 smoke (CDP 9224)
# → silent uninstall → verify cleanup and that isolated user data is preserved.
$ErrorActionPreference = "Continue"
function Stop-Atlas {
  Get-Process atlasgit -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  $wv = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*remote-debugging-port=9224*' -or $_.CommandLine -like '*remote-debugging-port=9223*' }
  foreach ($p in $wv) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
}
function Uninstall-Keys { Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.DisplayName -like 'atlasgit*' } }
function Data-Preserved {
  $probe = Join-Path $DataDir "preserve-probe.txt"
  New-Item -ItemType Directory -Force $DataDir | Out-Null
  Set-Content -Path $probe -Value "keep-me"
  return $probe
}
Stop-Atlas
$programDir = Join-Path $env:LOCALAPPDATA "atlasgit"
$exe = Join-Path $programDir "atlasgit.exe"
$uninstaller = Join-Path $programDir "uninstall.exe"
$startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) "atlasgit.lnk"
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) "atlasgit.lnk"
# Remove any previous install first.
if (Test-Path $uninstaller) { Start-Process -FilePath $uninstaller -ArgumentList "/S" -Wait; Start-Sleep -Seconds 2 }
if (Test-Path $DataDir) { Get-ChildItem $DataDir -Force | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue }

Write-Output "== installer =="
$inst = Get-Item $Installer
$sha = (Get-FileHash $Installer -Algorithm SHA256).Hash
Write-Output ("installer: {0} bytes ({1:N2} MiB) sha256={2}" -f $inst.Length, ($inst.Length / 1MB), $sha)
$p = Start-Process -FilePath $Installer -ArgumentList "/S" -PassThru -Wait
Write-Output ("silent install exit code: {0}" -f $p.ExitCode)
Start-Sleep -Seconds 2
Write-Output ("program dir exists: {0}" -f (Test-Path $programDir))
Write-Output ("atlasgit.exe exists: {0} ({1} bytes)" -f (Test-Path $exe), $(if (Test-Path $exe) { (Get-Item $exe).Length } else { 0 }))
Write-Output ("uninstall.exe exists: {0} ({1} bytes)" -f (Test-Path $uninstaller), $(if (Test-Path $uninstaller) { (Get-Item $uninstaller).Length } else { 0 }))
Write-Output ("start menu shortcut: {0}" -f (Test-Path $startMenu))
Write-Output ("desktop shortcut: {0}" -f (Test-Path $desktop))
$keys = Uninstall-Keys
Write-Output ("uninstall registry entries: {0} -> {1}" -f @($keys).Count, (($keys | ForEach-Object { "$($_.DisplayName) $($_.DisplayVersion) $($_.InstallLocation)" }) -join '; '))
(Get-ItemProperty $exe).VersionInfo | Select-Object ProductName, FileVersion, ProductVersion | Format-List | Out-String | Write-Output

Write-Output "== installed exe smoke =="
$probeFile = Data-Preserved
$wvStale = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*remote-debugging-port=9224*' }
foreach ($q in $wvStale) { Stop-Process -Id $q.ProcessId -Force -ErrorAction SilentlyContinue }
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9224"
$env:ATLAS_DATA_DIR = $DataDir
$env:ATLAS_OPEN_PATH = $Repo
$app = Start-Process -FilePath $exe -PassThru
$ready = $false
for ($i = 0; $i -lt 80; $i++) {
  Start-Sleep -Milliseconds 500
  try { $c = New-Object Net.Sockets.TcpClient; $c.Connect("127.0.0.1", 9224); $c.Close(); $ready = $true; break } catch { }
}
if ($ready) {
  Start-Sleep -Seconds 2
  node tools\tauri-release-smoke.mjs 2>&1 | ForEach-Object { Write-Output $_ }
  Start-Sleep -Milliseconds 500
  $app.Refresh()
  Write-Output ("installed atlasgit.exe working set MB: {0}" -f ([math]::Round($app.WorkingSet64 / 1MB, 1)))
} else {
  Write-Output "CDP port 9224 did not open for installed exe"
}
Stop-Atlas
Start-Sleep -Seconds 1

Write-Output "== silent uninstall =="
$u = Start-Process -FilePath $uninstaller -ArgumentList "/S" -PassThru
$gone = $false
for ($i = 0; $i -lt 60; $i++) { Start-Sleep -Milliseconds 500; if (-not (Test-Path $exe)) { $gone = $true; break } }
Start-Sleep -Seconds 1
Write-Output ("uninstaller process exit: {0}" -f $(if ($u.HasExited) { $u.ExitCode } else { "still running" }))
Write-Output ("atlasgit.exe removed: {0}; program dir removed: {1}" -f (-not (Test-Path $exe)), (-not (Test-Path $programDir)))
Write-Output ("start menu shortcut removed: {0}; desktop shortcut removed: {1}" -f (-not (Test-Path $startMenu)), (-not (Test-Path $desktop)))
Write-Output ("uninstall registry entries remaining: {0}" -f (@(Uninstall-Keys).Count))
Write-Output ("isolated user data preserved (probe file kept): {0}" -f (Test-Path $probeFile))
if (Test-Path $programDir) { Write-Output ("residual files in program dir: " + ((Get-ChildItem $programDir -Force | ForEach-Object { $_.Name }) -join ', ')) }
