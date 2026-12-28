# The Exchange module ships its own copies of some .NET libraries and Microsoft updates those late. PowerShell
# loads its own, newer copy instead. .trivyignore.yaml relies on that, so prove it for every library it names.
$ErrorActionPreference = 'Stop'
Import-Module ExchangeOnlineManagement -ErrorAction Stop
$moduleBase = (Get-Module ExchangeOnlineManagement).ModuleBase
foreach ($name in 'System.Text.Json', 'System.Security.Cryptography.Pkcs') {
    $bundled = Join-Path $moduleBase "netCore/$name.dll"
    $loaded = [Reflection.Assembly]::LoadFrom($bundled).Location
    if ($loaded -ne "$PSHOME/$name.dll") { throw "$name is loaded from $loaded, not from PowerShell itself" }
    $copies = @([Runtime.Loader.AssemblyLoadContext]::All | ForEach-Object { $_.Assemblies } | Where-Object { $_.GetName().Name -eq $name })
    if ($copies.Count -ne 1) { throw "$name is loaded more than once" }
    $versions = foreach ($path in $bundled, $loaded) { [version]([Diagnostics.FileVersionInfo]::GetVersionInfo($path).ProductVersion -replace '[+-].*') }
    # 10.0.16 fixes the vulnerabilities that .trivyignore.yaml waives for the module's copies.
    if ($versions[1] -lt [version]'10.0.16') { throw "PowerShell's $name $($versions[1]) is older than 10.0.16" }
    if ($versions[1] -lt $versions[0]) { throw "PowerShell's $name $($versions[1]) is older than the module's $($versions[0])" }
    Write-Output "$name $($versions[1]) from PowerShell replaces the module's $($versions[0])"
}
