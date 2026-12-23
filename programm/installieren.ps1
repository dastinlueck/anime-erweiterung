# Kopiert die Erweiterung in den Benutzerordner und richtet das Update bei der Anmeldung ein.
# Braucht keine Administratorrechte.
param([switch]$Entfernen, [string]$Ziel = (Join-Path $env:USERPROFILE 'Anime-Erweiterung'),
      [string]$Autostart = [Environment]::GetFolderPath('Startup'), [switch]$Still)

$ErrorActionPreference = 'Stop'
$Paket = Split-Path -Parent $PSScriptRoot
$Link = Join-Path $Autostart 'Anime-Erweiterung Update.lnk'

if ($Entfernen) {
    if (Test-Path $Link) { Remove-Item $Link }
    Write-Host "`nDie automatischen Updates sind aus."
    Write-Host "Zum Entfernen noch in Chrome unter chrome://extensions auf `"Entfernen`" klicken"
    Write-Host "und danach diesen Ordner löschen: $Ziel`n"
    exit 0
}

$Ordner = Join-Path $Ziel 'chrome-erweiterung'
New-Item -ItemType Directory -Force $Ordner | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'update.ps1') $Ziel -Force
Copy-Item (Join-Path $Paket 'quelle.txt') $Ziel -Force
# Eine schon installierte Erweiterung bleibt; das Update darunter bringt sie auf den neuesten Stand
if (-not (Test-Path (Join-Path $Ordner 'manifest.json'))) {
    Copy-Item (Join-Path $Paket 'chrome-erweiterung\*') $Ordner -Recurse -Force
}

$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut($Link)
$lnk.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $Ziel 'update.ps1')`""
$lnk.WorkingDirectory = $Ziel
$lnk.WindowStyle = 7
$lnk.Description = 'Hält die Anime-Erweiterung für Chrome aktuell'
$lnk.Save()

if ($Still) { exit 0 }
Write-Host "`nSuche nach der neuesten Version ..."
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Ziel 'update.ps1') -Versuche 1
Write-Host @"

Fast fertig. Jetzt einmal in Chrome laden:

  1. In Chrome oben eingeben:  chrome://extensions
  2. Oben rechts den Entwicklermodus einschalten (und anlassen).
  3. Oben links auf "Entpackte Erweiterung laden" klicken und diesen Ordner wählen:

     $Ordner

  4. Rechts oben auf das Puzzle-Symbol klicken, die Erweiterung öffnen
     und auf "Zugriff erlauben" klicken.

Updates kommen ab jetzt bei jeder Windows-Anmeldung von selbst.

"@
explorer.exe $Ziel
