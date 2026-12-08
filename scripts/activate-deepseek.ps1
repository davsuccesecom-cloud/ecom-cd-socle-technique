# Active DeepSeek pour WariTrack (Firebase Functions).
# Usage : clic droit > Exécuter avec PowerShell, ou :
#   powershell -ExecutionPolicy Bypass -File .\scripts\activate-deepseek.ps1
#
# La clé n'est jamais affichée en clair et n'est jamais commitée : functions/.env
# est ignoré par Git.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root "functions\.env"

Write-Host ""
Write-Host "Activation de DeepSeek pour WariTrack" -ForegroundColor Cyan
Write-Host "Colle ta clé API DeepSeek (elle commence par sk-)." -ForegroundColor Gray
$secure = Read-Host "Clé DeepSeek" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

$key = $key.Trim()
if (-not $key.StartsWith("sk-")) {
  Write-Host "Clé invalide : elle doit commencer par sk-." -ForegroundColor Red
  exit 1
}

$lines = @()
if (Test-Path $envFile) {
  $lines = Get-Content $envFile | Where-Object { $_ -notmatch '^DEEPSEEK_API_KEY=' }
}
$lines += "DEEPSEEK_API_KEY=$key"

$utf8 = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllLines($envFile, $lines, $utf8)
Write-Host "Clé enregistrée dans functions/.env (non versionné)." -ForegroundColor Green

Write-Host "Déploiement des Cloud Functions..." -ForegroundColor Cyan
Push-Location $root
try {
  firebase deploy --only functions --project meta-capi-app
} finally {
  Pop-Location
}

Write-Host "Terminé. L'Analyste Direction utilise maintenant DeepSeek." -ForegroundColor Green
