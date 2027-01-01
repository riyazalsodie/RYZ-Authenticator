param(
  [string]$FilePath = "src-tauri\target\release\ryz-authenticator.exe",
  [switch]$SkipTimestamp
)
$ErrorActionPreference = "Stop"
$subject = "CN=RYZ Authenticator (Self-Signed)"
$cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object { $_.Subject -eq $subject } | Select-Object -First 1
if (-not $cert) {
  Write-Host "Creating self-signed code-signing certificate..."
  $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $subject -CertStoreLocation Cert:\CurrentUser\My -KeyUsage DigitalSignature -KeyExportPolicy Exportable -NotAfter (Get-Date).AddYears(5)
}
$cerPath = Join-Path $PSScriptRoot "..\packaging\windows\ryz-codesign.cer"
Export-Certificate -Cert $cert -FilePath $cerPath -Force | Out-Null
$params = @{
  FilePath = (Resolve-Path $FilePath)
  Certificate = $cert
  HashAlgorithm = "SHA256"
}
if (-not $SkipTimestamp) {
  $params.TimestampServer = "http://timestamp.digicert.com"
}
$result = Set-AuthenticodeSignature @params
$verify = Get-AuthenticodeSignature $FilePath
Write-Host "Signed: $FilePath"
Write-Host "Status: $($verify.Status) - $($verify.StatusMessage)"
Write-Host "Signer: $($verify.SignerCertificate.Subject)"
Write-Host "Thumbprint: $($verify.SignerCertificate.Thumbprint)"
