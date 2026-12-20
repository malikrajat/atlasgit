param(
  [string]$Exe = "D:\project\karaken\src-tauri\target\release\atlasgit.exe",
  [string]$Repo = "D:\project\karaken\.tmp\ui-ai-repo",
  [string]$DataDir = "D:\project\karaken\.tmp\ui-ai-data",
  [switch]$KeepRunning
)
# Launches the packaged atlasgit release with an isolated profile, opens the disposable UI test repo,
# waits for WebView2 remote debugging, runs tools/tauri-ai-flow.mjs, then shuts the app down.
$stale = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*remote-debugging-port=9223*' }
foreach ($p in $stale) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
Get-Process atlasgit -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe } | Stop-Process -Force -ErrorAction SilentlyContinue
if (Test-Path $DataDir) { Remove-Item -Recurse -Force $DataDir }
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9223"
$env:ATLAS_DATA_DIR = $DataDir
$env:ATLAS_OPEN_PATH = $Repo
$proc = Start-Process -FilePath $Exe -PassThru
$ready = $false
for ($i = 0; $i -lt 80; $i++) {
  Start-Sleep -Milliseconds 500
  try {
    $client = New-Object Net.Sockets.TcpClient
    $client.Connect("127.0.0.1", 9223)
    $client.Close()
    $ready = $true
    break
  } catch { }
}
if (-not $ready) { Write-Output "CDP port 9223 did not open"; exit 2 }
Start-Sleep -Seconds 2
node tools\tauri-ai-flow.mjs $Repo
$code = $LASTEXITCODE
Start-Sleep -Milliseconds 500
$proc.Refresh()
Write-Output "flow exit code: $code"
Write-Output ("atlasgit working set MB: " + [math]::Round($proc.WorkingSet64 / 1MB, 1))
if (-not $KeepRunning) {
  Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 800
  $left = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*remote-debugging-port=9223*' }
  foreach ($p in $left) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
}
exit $code
