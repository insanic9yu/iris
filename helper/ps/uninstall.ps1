# Job: from iris-elevate.exe in $env:IRIS_JOB_JSON (the script itself comes from the exe, via stdin)
$ErrorActionPreference = 'Stop'
try {
  $j = $env:IRIS_JOB_JSON | ConvertFrom-Json
  $dir = $j.dir
  $exes = @()
  if ([System.IO.Directory]::Exists($dir)) { $exes = @(Get-ChildItem -LiteralPath $dir -Recurse -Filter '*.exe' -File -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName }) }
  $un = $j.uninstaller
  if ($un -and [System.IO.File]::Exists($un)) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $un
    $psi.WorkingDirectory = $dir
    $psi.Arguments = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART'
    $psi.UseShellExecute = $false
    $p = [System.Diagnostics.Process]::Start($psi)
    $p.WaitForExit()
    $t = 0
    while ([System.IO.File]::Exists($un) -and $t -lt 1800) { Start-Sleep -Milliseconds 500; $t++ }
  }
  $sha = [System.Security.Cryptography.SHA1]::Create()
  foreach ($e in $exes) {
    try {
      $h = [System.BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($e.ToLowerInvariant()))).Replace('-', '').Substring(0, 16)
      Remove-NetFirewallRule -Name ('Iris-' + $h + '-allow'), ('Iris-' + $h + '-block') -ErrorAction SilentlyContinue
    } catch {}
  }
  if ([System.IO.Directory]::Exists($dir)) { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }
  if ([System.IO.Directory]::Exists($dir)) { exit 3 }
  exit 0
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 9998
}
