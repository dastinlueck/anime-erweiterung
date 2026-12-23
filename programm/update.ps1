# Holt die neueste Version der Erweiterung von GitHub in den Ordner chrome-erweiterung.
# Laeuft bei jeder Windows-Anmeldung unsichtbar. Tauscht nur die Dateien der Erweiterung aus,
# nie sich selbst. Die Erweiterung merkt die neue Version und laedt sich in Chrome selbst neu.
param([string]$ManifestUrl, [string]$ZipUrl, [int]$Versuche = 5, [int]$Pause = 30)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Ordner = Join-Path $PSScriptRoot 'chrome-erweiterung'
$Quelle = (Get-Content (Join-Path $PSScriptRoot 'quelle.txt') -Raw).Trim()
if ($Quelle -notmatch '^[\w.-]+/[\w.-]+$') { throw "quelle.txt ist ungültig: $Quelle" }
if (-not $ManifestUrl) { $ManifestUrl = "https://raw.githubusercontent.com/$Quelle/main/chrome-erweiterung/manifest.json" }
if (-not $ZipUrl) { $ZipUrl = "https://codeload.github.com/$Quelle/zip/refs/heads/main" }

function Write-Log($Text) {
    $log = Join-Path $PSScriptRoot 'update.log'
    if ((Test-Path $log) -and (Get-Item $log).Length -gt 100KB) { Remove-Item $log }
    "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $Text" | Out-File $log -Append -Encoding utf8
    Write-Host $Text
}
function Get-Version($Datei) {
    if (-not (Test-Path $Datei)) { return [version]'0.0' }
    [version](Get-Content $Datei -Raw -Encoding UTF8 | ConvertFrom-Json).version
}

function Update-Extension {
    $alt = Get-Version (Join-Path $Ordner 'manifest.json')
    $neu = [version](Invoke-RestMethod $ManifestUrl -TimeoutSec 20).version
    if ($neu -le $alt) { Write-Log "Version $alt ist aktuell."; return }

    $temp = Join-Path ([IO.Path]::GetTempPath()) ("anime-erweiterung-" + [guid]::NewGuid())
    New-Item -ItemType Directory $temp | Out-Null
    try {
        $zip = Join-Path $temp 'neu.zip'
        Invoke-WebRequest $ZipUrl -OutFile $zip -UseBasicParsing -TimeoutSec 60
        Expand-Archive $zip (Join-Path $temp 'inhalt')
        $von = Get-ChildItem (Join-Path $temp 'inhalt') -Directory | ForEach-Object { Join-Path $_.FullName 'chrome-erweiterung' } |
            Where-Object { Test-Path (Join-Path $_ 'manifest.json') } | Select-Object -First 1
        if (-not $von) { throw 'Im Download fehlt die Erweiterung.' }
        $neu = Get-Version (Join-Path $von 'manifest.json')
        if ($neu -le $alt) { Write-Log "Version $alt ist aktuell."; return }
        # manifest.json zuletzt: Erst daran erkennt die Erweiterung, dass alles da ist
        New-Item -ItemType Directory -Force $Ordner | Out-Null
        Copy-Item (Join-Path $von '*') $Ordner -Recurse -Force -Exclude 'manifest.json'
        Copy-Item (Join-Path $von 'manifest.json') $Ordner -Force
        Write-Log "Aktualisiert: $alt -> $neu"
    } finally {
        Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

for ($i = 1; $i -le $Versuche; $i++) {
    try { Update-Extension; exit 0 }
    catch {
        Write-Log "Versuch ${i}: $($_.Exception.Message)"
        if ($i -lt $Versuche) { Start-Sleep -Seconds $Pause } # nach der Anmeldung fehlt oft noch das Internet
    }
}
exit 1
