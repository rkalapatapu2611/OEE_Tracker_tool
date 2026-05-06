<#
.SYNOPSIS
    Installs the Digital OEE Tool as a Windows service via NSSM.

.DESCRIPTION
    NSSM (the Non-Sucking Service Manager) wraps any executable as a
    Windows service. We point it at the venv Python and serve.py so the
    waitress WSGI server runs as a service that starts on boot.

.PREREQUISITES
    - NSSM installed and on PATH (https://nssm.cc/). Verify with: nssm --version
    - A venv at .\.venv with requirements.txt installed.
    - .env populated with SQL_* credentials in the project root.

.USAGE
    From an *elevated* PowerShell prompt at the project root:
        .\deploy\install-service.ps1

    To uninstall:
        nssm stop  DigitalOEETool
        nssm remove DigitalOEETool confirm
#>

$ErrorActionPreference = "Stop"

$ServiceName = "DigitalOEETool"
$ProjectRoot = (Resolve-Path "$PSScriptRoot\..").Path
$PythonExe   = Join-Path $ProjectRoot ".venv\Scripts\python.exe"
$EntryPoint  = Join-Path $ProjectRoot "serve.py"
$LogDir      = Join-Path $ProjectRoot "logs"

if (-not (Test-Path $PythonExe)) {
    throw "Python not found at $PythonExe. Create .venv and install requirements first."
}
if (-not (Test-Path $EntryPoint)) {
    throw "Entry point not found at $EntryPoint."
}
if (-not (Test-Path $LogDir)) {
    New-Item -ItemType Directory -Path $LogDir | Out-Null
}

Write-Host "Installing service '$ServiceName'..." -ForegroundColor Cyan

nssm install   $ServiceName $PythonExe $EntryPoint
nssm set       $ServiceName AppDirectory $ProjectRoot
nssm set       $ServiceName DisplayName "Digital OEE Tool (Line 04)"
nssm set       $ServiceName Description "Production terminal web app for Line 04. Captures runs and downtime, exports to SQL Server."
nssm set       $ServiceName Start SERVICE_AUTO_START
nssm set       $ServiceName AppStdout (Join-Path $LogDir "service.out.log")
nssm set       $ServiceName AppStderr (Join-Path $LogDir "service.err.log")
nssm set       $ServiceName AppRotateFiles 1
nssm set       $ServiceName AppRotateBytes 10485760

Write-Host "Starting service..." -ForegroundColor Cyan
nssm start $ServiceName

Write-Host "Service '$ServiceName' installed and started." -ForegroundColor Green
Write-Host "Logs: $LogDir"
