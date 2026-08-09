# Install a Windows Scheduled Task that starts Yep Anywhere at user logon.
#
# Windows counterpart of scripts/install-launchagents.sh (macOS LaunchAgent).
# The LaunchAgent runs with RunAtLoad + KeepAlive in the user's gui domain; here
# we use a logon-triggered Scheduled Task scoped to the current user, with
# "restart on failure" to approximate launchd's KeepAlive.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install-task-scheduler.ps1
#   (optionally with --no-start to register without starting immediately)

$ErrorActionPreference = "Stop"

$TaskName = "YepAnywhereServer"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$RepoRoot = Resolve-Path (Join-Path $ScriptDir "..")
$CliJs = Join-Path $RepoRoot "dist/npm-package/dist/cli.js"
$ServerPort = if ($env:YEP_DEPLOY_PORT) { $env:YEP_DEPLOY_PORT } else { "8022" }
$StartNow = $true

foreach ($a in $args) {
  if ($a -eq "--no-start") { $StartNow = $false }
  elseif ($a -eq "-h" -or $a -eq "--help") {
    Write-Host "Install Yep Anywhere logon Scheduled Task.`nOptions:`n  --no-start   Register without starting the task immediately"
    exit 0
  }
}

if (-not (Test-Path $CliJs)) {
  Write-Host "ERROR: bundled CLI not found at $CliJs" -ForegroundColor Red
  Write-Host "Run 'pnpm build:bundle' (or 'pnpm deploy --server-only') once to build dist/npm-package, then retry." -ForegroundColor Red
  exit 1
}

# Resolve node.exe. The S4U task runs without the user's PATH, so we must bake
# an absolute path resolved at install time into the task action.
$nodeExe = $env:YEP_NODE_EXE
if (-not $nodeExe -or -not (Test-Path $nodeExe)) {
  $nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
}
if (-not $nodeExe -or -not (Test-Path $nodeExe)) {
  $wbNode = "C:\Users\Administrator\.workbuddy\binaries\node\versions\22.22.2\node.exe"
  if (Test-Path $wbNode) { $nodeExe = $wbNode }
}
if (-not $nodeExe -or -not (Test-Path $nodeExe)) {
  Write-Host "ERROR: node.exe not found. Set `$env:YEP_NODE_EXE or install node." -ForegroundColor Red
  exit 1
}

# Runtime env vars must live at Machine scope: an S4U task does not load the
# user profile, so user-level env (and the spawning shell's env) is invisible.
[Environment]::SetEnvironmentVariable("NODE_ENV", "production", "Machine")
[Environment]::SetEnvironmentVariable("NODE_OPTIONS", "--use-system-ca", "Machine")
[Environment]::SetEnvironmentVariable("LOG_TO_FILE", "true", "Machine")
[Environment]::SetEnvironmentVariable("LOG_LEVEL", "info", "Machine")

$action = New-ScheduledTaskAction -Execute $nodeExe -Argument "`"$CliJs`" --port $ServerPort --host 0.0.0.0" -WorkingDirectory $RepoRoot
$logonTrig = New-ScheduledTaskTrigger -AtLogOn
$selfHeal = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 10) -RepetitionDuration (New-TimeSpan -Days 365)
$settings = New-ScheduledTaskSettingsSet `
  -Hidden `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit (New-TimeSpan -Hours 0) `
  -MultipleInstances IgnoreNew

# S4U: run whether or not the user is logged on, with no console window to close.
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType S4U -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($logonTrig, $selfHeal) -Settings $settings -Principal $principal -Force | Out-Null

Write-Host "==> Installed Scheduled Task '$TaskName' (logon + 10-min self-heal, S4U, hidden)." -ForegroundColor Green
Write-Host "    launches: $nodeExe $CliJs --port $ServerPort --host 0.0.0.0" -ForegroundColor DarkGray
Write-Host "    logs:     $env:USERPROFILE\.yep-anywhere\logs\*.log" -ForegroundColor DarkGray

if ($StartNow) {
  Write-Host "==> Starting task now ..." -ForegroundColor Green
  Start-ScheduledTask -TaskName $TaskName
  Write-Host "    Task started. The server will launch in the background." -ForegroundColor DarkGray
}
