param([ValidateSet("start","stop")][string]$Action = "start")
$ErrorActionPreference="Stop"
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot "../.local"))
$cluster = Join-Path $root "pg17"
$secret = Join-Path $root "pg-password"
$appSecret = Join-Path $root "db-app-password"
function Invoke-DatabaseBinary([string]$Name,[string[]]$Arguments) {
    & $Name @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Name failed ($LASTEXITCODE)" }
}
foreach ($path in $root,$cluster,$secret,$appSecret) {
    if ((Test-Path -LiteralPath $path) -and (Get-Item -Force -LiteralPath $path).LinkType) {
        throw "Refusing linked PostgreSQL paths"
    }
}
if ($Action -eq "stop") {
    Invoke-DatabaseBinary pg_ctl @("-D",$cluster,"-m","fast","-w","stop")
    return
}
New-Item -ItemType Directory -Path $root -Force | Out-Null
if (!(Test-Path "$cluster/PG_VERSION")) {
    if ((& initdb --version) -notmatch 'PostgreSQL\) 17\.') { throw "Expected PostgreSQL 17 on PATH" }
    if (!(Test-Path $secret)) {
        [guid]::NewGuid().ToString("N") | Set-Content $secret -Encoding ascii
    }
    Invoke-DatabaseBinary initdb @("-D",$cluster,"-U","local_owner","-E","UTF8","--locale=C","--auth=scram-sha-256","--pwfile=$secret")
}
if ((Get-Content "$cluster/PG_VERSION") -ne "17") { throw "Expected PostgreSQL 17" }
& pg_ctl -D $cluster status | Out-Null
if ($LASTEXITCODE -ne 0) {
    if ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains 55438) {
        throw "Port 55438 is occupied by another instance"
    }
    # The postgres daemon must not hold the caller's redirected output stream open.
    $ctl = Start-Process -FilePath (Get-Command pg_ctl.exe).Source -WindowStyle Hidden -PassThru -ArgumentList @(
        '-D', ('"'+$cluster+'"'), '-l', ('"'+$root+'/postgres.log"'), '-o', '"-h 127.0.0.1 -p 55438"', '-w', 'start'
    ) -RedirectStandardOutput "$root/pg-start.out" -RedirectStandardError "$root/pg-start.err"
    $ctl.WaitForExit()
    if ($ctl.ExitCode -ne 0) {throw "PostgreSQL start failed. See .local/pg-start.err and postgres.log"}
}
$pass = (Get-Content $secret -Raw).Trim()
$oldPassword = $env:PGPASSWORD
try {
    $env:PGPASSWORD=$pass
    $clientArgs=@("-X","-w","-h","127.0.0.1","-p","55438","-U","local_owner","-d","postgres","-v","ON_ERROR_STOP=1")
    $actual = & psql @clientArgs -Atc "show data_directory"
    if ($LASTEXITCODE -ne 0 -or !$actual -or [IO.Path]::GetFullPath($actual) -ne $cluster) {
        throw "Unexpected PostgreSQL data directory. No role or database changes allowed."
    }
    $exists = & psql @clientArgs -Atc "select 1 from pg_database where datname='shuyu'"
    if ($LASTEXITCODE -ne 0) { throw "Cannot connect to isolated development server" }
    if (!(Test-Path $appSecret)) {
        [guid]::NewGuid().ToString("N") | Set-Content $appSecret -Encoding ascii
    }
    $clientPass=(Get-Content $appSecret -Raw).Trim()
    if ($clientPass -notmatch '^[a-f0-9]{32}$') { throw "Invalid local app credential" }
    $hasRole = & psql @clientArgs -Atc "select 1 from pg_roles where rolname='shuyu'"
    if ($LASTEXITCODE -ne 0) { throw "Cannot check local database role" }
    if (!$hasRole) {
        Invoke-DatabaseBinary psql ($clientArgs + @("-c","CREATE ROLE shuyu LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE"))
    }
    $env:PGPASSWORD=$clientPass
    & psql -X -w -h 127.0.0.1 -p 55438 -U shuyu -d postgres -Atc "select 1" 2>$null | Out-Null
    $env:PGPASSWORD=$pass
    if ($LASTEXITCODE -ne 0) {
        "ALTER ROLE shuyu PASSWORD '$clientPass';" | & psql @clientArgs
        if ($LASTEXITCODE -ne 0) { throw "Cannot set local app credential" }
    }
    if (!$exists) { Invoke-DatabaseBinary psql ($clientArgs + @("-c","CREATE DATABASE shuyu OWNER shuyu")) }
} finally { $env:PGPASSWORD=$oldPassword }
$env:DB_URL="jdbc:postgresql://127.0.0.1:55438/shuyu"
$env:DB_USER="shuyu"
$env:DB_PASSWORD=$clientPass
Write-Host "Development PostgreSQL ready on 127.0.0.1:55438"
