@echo off
rem Windows: double-click to reach Sales Suite on your own AWS server. It opens a safe tunnel (SSH) and then your browser.
rem The first lines start the PowerShell text below, which does the work.
title Sales Suite on AWS
set "CONNECT_FILE=%~f0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -Command "if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') { Write-Host 'This computer is managed in a way that stops this file from working. Use a computer of your own.'; exit 1 }; $t = [IO.File]::ReadAllText($env:CONNECT_FILE); $mark = '#---' + 'PowerShell---'; Invoke-Expression $t.Substring($t.IndexOf($mark) + $mark.Length)"
set "RESULT=%ERRORLEVEL%"
if not defined NO_WAIT pause
exit /b %RESULT%

#---PowerShell---
$name = 'sales-suite'; $title = 'Sales Suite'; $port = 4620
$sshPort = if ($env:SSH_PORT) { $env:SSH_PORT } else { '22' }
$folder = Join-Path $env:LOCALAPPDATA "$name-server"
$saved = Join-Path $folder 'server.json'
$known = Join-Path $folder 'known_hosts'
$log = Join-Path $folder 'connect.log'

function Stop-Here([string]$why) { Write-Host ''; Write-Host $why -ForegroundColor Yellow; exit 1 }
function Test-Ready { foreach ($h in '127.0.0.1', 'localhost') { try { if ((Invoke-RestMethod "http://${h}:$port/api/health" -TimeoutSec 5).app -eq $name) { return $true } } catch { } }; $false }
function Test-Address([string]$a) { $a -match '^[A-Za-z0-9][A-Za-z0-9.:-]*$' }
function Read-Key {
  $k = "$(Read-Host 'The key file (drag it into this window, then press Enter)')".Trim().Trim('"').Trim("'")
  $k = [Environment]::ExpandEnvironmentVariables($k)
  if ($k -match '^~[\\/]') { $k = Join-Path $env:USERPROFILE $k.Substring(2) }
  if ($k -and (Test-Path -LiteralPath $k -PathType Leaf)) { (Get-Item -LiteralPath $k -Force).FullName } else { $k }
}

$ssh = "$env:SystemRoot\System32\OpenSSH\ssh.exe"
if (-not (Test-Path -LiteralPath $ssh)) { $ssh = (Get-Command ssh.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source }
if (-not $ssh) { Stop-Here 'Windows'' own SSH program is missing. Search for "Optional features" in the Windows Settings, and add "OpenSSH Client".' }
New-Item -ItemType Directory -Force -Path $folder | Out-Null

if ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object { $_.Port -eq $port }) {
  if (Test-Ready) { Stop-Here "$title already answers on this computer: open http://localhost:$port in your browser. If that is not the one on your server, close it first (the program itself, or another window like this one)." }
  Stop-Here "Another program on this computer uses the address $title needs (port $port). Close it, then start this again."
}

$server = $null
try { $server = Get-Content -LiteralPath $saved -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json } catch { }
if (-not ($server -and $server.address -and (Test-Address $server.address) -and $server.key -and (Test-Path -LiteralPath $server.key -PathType Leaf))) {
  $address = "$(Read-Host 'The address of your server (for example 203.0.113.10)')".Trim()
  if (-not (Test-Address $address)) { Stop-Here 'That is not an address. Start again and type it as AWS shows it.' }
  $key = Read-Key
  if (-not $key -or -not (Test-Path -LiteralPath $key -PathType Leaf)) { Stop-Here "There is no key file at: $key" }
  if ("$(Get-Content -LiteralPath $key -TotalCount 1 -ErrorAction SilentlyContinue)" -notmatch 'PRIVATE KEY') { Stop-Here 'That is not a key file. The one from AWS ends in .pem.' }
  if ($key.Contains('%')) { Stop-Here 'The folder or name of the key file has a % sign in it, which SSH cannot use. Copy the key file to another folder and start this again.' }
  $server = [pscustomobject]@{ address = $address; key = $key }
}

$rightsMended = $false
for (;;) {
  Write-Host "Connecting to $($server.address) ..."
  $options = "-N -L localhost:${port}:127.0.0.1:${port} -p $sshPort -i `"$($server.key)`" -o IdentitiesOnly=yes -o BatchMode=yes -o ExitOnForwardFailure=yes -o GatewayPorts=no -o ConnectTimeout=15 -o ServerAliveInterval=30 -o StrictHostKeyChecking=accept-new -o `"UserKnownHostsFile=\`"$known\`"`" ubuntu@$($server.address)"
  $tunnel = Start-Process $ssh -ArgumentList $options -NoNewWindow -PassThru -RedirectStandardError $log
  $null = $tunnel.Handle
  $opened = $false; $told = 0; $clock = [Diagnostics.Stopwatch]::StartNew()
  try {
    while (-not $tunnel.HasExited) {
      if (-not $opened) {
        if (Test-Ready) {
          $opened = $true
          [IO.File]::WriteAllText($saved, ($server | ConvertTo-Json))
          Write-Host "Connected. $title opens in your browser: http://localhost:$port" -ForegroundColor Green
          Write-Host 'Leave this window open while you use it. Close it to disconnect.'
          if (-not $env:NO_BROWSER) { Start-Process "http://localhost:$port" }
        } elseif ($told -eq 0 -and $clock.Elapsed.TotalSeconds -gt 25) {
          $told = 1; Write-Host "The server answers, but $title isn't ready yet. A new server needs ten minutes or more. Still trying ..."
        } elseif ($told -eq 1 -and $clock.Elapsed.TotalMinutes -gt 25) {
          $told = 2; Write-Host "This takes too long. Open the server's page at AWS, choose Connect using SSH, and paste this line (the clipboard icon, Ctrl+V into its box, a right-click on the black window, Enter): sudo sh /opt/$name/aws/launch.sh`nIf it says there is no such file, delete the server and make it again. Its log is /var/log/cloud-init-output.log" -ForegroundColor Yellow
        }
      }
      Start-Sleep -Seconds 1
    }
  } finally { if (-not $tunnel.HasExited) { $tunnel.Kill() } }

  $said = "$(Get-Content -LiteralPath $log -Raw -ErrorAction SilentlyContinue)".Trim()
  if ($opened) { Stop-Here 'The connection ended. Start this again to reconnect.' }
  if ($said -match 'UNPROTECTED PRIVATE KEY' -and -not $rightsMended) {
    # SSH refuses a key file that others can read. From now on only you can.
    $rightsMended = $true
    & "$env:SystemRoot\System32\icacls.exe" $server.key /inheritance:r /grant:r "*$([Security.Principal.WindowsIdentity]::GetCurrent().User.Value):F" | Out-Null
    & "$env:SystemRoot\System32\icacls.exe" $server.key /remove:g '*S-1-5-32-545' '*S-1-5-11' '*S-1-1-0' | Out-Null
    continue
  }
  if ($said -match 'UNPROTECTED PRIVATE KEY') { Remove-Item -LiteralPath $saved -ErrorAction SilentlyContinue; Stop-Here 'Other people on this computer can read the key file, so SSH refuses it. Copy the file into a folder of your own, and start this again.' }
  if ($said -match 'Permission denied \(publickey|invalid format|error in libcrypto') { Remove-Item -LiteralPath $saved -ErrorAction SilentlyContinue; Stop-Here "The server didn't accept this key file. Start again and choose the key you downloaded for this server." }
  if ($said -match 'cannot listen to port|bind .*(denied|in use)') { Stop-Here "Windows does not give the address $title needs (port $port) at the moment. Restart the computer, then try again." }
  if ($said -match 'identification has changed') {
    Write-Host ''
    Write-Host 'This address belongs to another server than before.' -ForegroundColor Yellow
    if ("$(Read-Host 'Type YES if you made a new server. Otherwise press Enter to stop')".Trim() -cne 'YES') { Stop-Here 'Stopped. Look at the address of your server at AWS.' }
    Remove-Item -LiteralPath $known
    continue
  }
  Write-Host ''
  Write-Host "The server didn't answer. Check that it is running, and that the SSH rule on its Networking tab holds your present internet address, the short kind (search the web for: what is my IPv4)." -ForegroundColor Yellow
  if ($said) { Write-Host ($said -split "`n")[-1] }
  $address = "$(Read-Host 'If the address of the server changed, type the new one. Otherwise press Enter to stop')".Trim()
  if (-not $address) { exit 1 }
  if (-not (Test-Address $address)) { Stop-Here 'That is not an address. Start again and type it as AWS shows it.' }
  $server.address = $address
}
