param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$App
)

$ErrorActionPreference = 'Stop'
$Installer = (Resolve-Path -LiteralPath $Installer).Path
$App = (Resolve-Path -LiteralPath $App).Path
$dest = Split-Path -Parent $App
$profileDir = Join-Path ([IO.Path]::GetTempPath()) ("quarry-mcp-" + [guid]::NewGuid())
$null = New-Item -ItemType Directory -Path $profileDir
$started = $false
$server = [Diagnostics.Process]::new()
$server.StartInfo.FileName = $App
$server.StartInfo.Arguments = '--mcp --demo-dir "' + $profileDir + '"'
$server.StartInfo.UseShellExecute = $false
$server.StartInfo.RedirectStandardInput = $true
$server.StartInfo.RedirectStandardOutput = $true
$server.StartInfo.CreateNoWindow = $true

function Test-QuarryServer([int]$Id) {
    if ($server.HasExited) { throw 'Installer closed the MCP server' }
    $server.StandardInput.WriteLine('{"jsonrpc":"2.0","id":' + $Id + ',"method":"ping"}')
    $line = $server.StandardOutput.ReadLineAsync()
    if (!$line.Wait(10000)) { throw 'No response from the MCP server' }
    $reply = $line.Result | ConvertFrom-Json
    if ($reply.id -ne $Id -or $null -eq $reply.result) { throw 'Unexpected MCP response' }
}

function Start-QuarryUpdate {
    # NSIS requires /D as the last argument, without quotes even for spaces.
    Start-Process $Installer -ArgumentList "/S /UPDATE /D=$dest" -PassThru
}

try {
    $started = $server.Start()
    if (!$started) { throw 'Could not start the installed MCP server' }
    Test-QuarryServer 1
    $original = (Get-FileHash -LiteralPath $App).Hash

    # A client that started between preflight and replacement must survive.
    $blocked = Start-QuarryUpdate
    if (!$blocked.WaitForExit(30000)) { throw 'Installer did not time out' }
    if ($blocked.ExitCode -eq 0) { throw 'Installer ignored a running server' }
    Test-QuarryServer 2
    if ((Get-FileHash -LiteralPath $App).Hash -ne $original) { throw 'Replaced a busy executable' }
    Write-Host 'Blocked update left the original server running'

    # Reproduce the overlap between the installer and the exiting app.
    $update = Start-QuarryUpdate
    Start-Sleep -Milliseconds 1500
    if ($update.HasExited) { throw 'Installer did not wait for the previous process' }
    Test-QuarryServer 3
    $server.StandardInput.Close()
    if (!$server.WaitForExit(10000)) { throw 'MCP server did not exit on EOF' }
    if (!$update.WaitForExit(30000)) { throw 'Update timed out after the previous process exited' }
    if ($update.ExitCode -ne 0) { throw "Update failed with exit code $($update.ExitCode)" }
    Write-Host 'Installer waited for a clean exit and completed the update'
} finally {
    if ($started -and !$server.HasExited) { $server.StandardInput.Close() }
    $server.Dispose()
    Remove-Item -LiteralPath $profileDir -Recurse -Force
}
