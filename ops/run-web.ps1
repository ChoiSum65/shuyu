param([switch]$Build, [switch]$Seed, [switch]$Test, [switch]$Baseline, [switch]$KeepTestData)
if ($Baseline) { $Test=$true }
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
. "$PSScriptRoot/dev-env.ps1"
if ((& node -p "process.versions.node.split('.')[0]") -ne "24") { throw "Select Node 24 on PATH" }
if (!(Test-Path "$env:JAVA_HOME/bin/javac.exe") -or (& "$env:JAVA_HOME/bin/javac.exe" -version) -notmatch 'javac 21\.') {
    if ($env:JAVA21_HOME) { $env:JAVA_HOME=$env:JAVA21_HOME }
    else { throw "Set JAVA_HOME or JAVA21_HOME to JDK 21" }
}
$env:MAVEN_USER_HOME="$PWD/.local/maven"
function Assert-Result([string]$Step) {
    if ($LASTEXITCODE -ne 0) { throw "$Step failed with exit code $LASTEXITCODE" }
}
function Wait-ServiceHttp([string]$Url, $Process) {
    for ($i=0; $i -lt 45; $i++) {
        if ($Process.HasExited) { throw "Service stopped. See .local logs." }
        try {
            $r=Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
            if ($r.StatusCode -eq 200) { return }
        } catch { Start-Sleep -Seconds 1 }
    }
    throw "Timed out waiting for $Url"
}
foreach ($port in 18080,3000) {
    if ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains $port) {
        throw "Port $port is busy. Stop that development server first."
    }
}
New-Item -ItemType Directory -Path .local -Force | Out-Null
if ($Build) {
    pnpm install --frozen-lockfile
    Assert-Result "pnpm install"
    pnpm check
    Assert-Result "frontend checks"
    pnpm build
    Assert-Result "Nuxt build"
    & "$PSScriptRoot/verify-api.ps1"
}
if (!(Test-Path backend/api/target/api-0.1.0.jar) -or !(Test-Path frontend/web/.output/server/index.mjs)) {
    throw "Build the application first with -Build"
}
& "$PSScriptRoot/local-db.ps1"
if (!$env:DB_PASSWORD) {throw "Missing local DB configuration"}
if ($Test) {
    # Isolate browser writes and expiring invitation samples from the preview database.
    $schema = "test_ci_" + [guid]::NewGuid().ToString("N").Substring(0,12)
    $saved=$env:PGPASSWORD
    try {
        $env:PGPASSWORD=$env:DB_PASSWORD
        & psql -X -w -h 127.0.0.1 -p 55438 -U shuyu -d shuyu -v ON_ERROR_STOP=1 -c "CREATE SCHEMA $schema"
        Assert-Result "create test schema"
    } finally { $env:PGPASSWORD=$saved }
    $env:DB_URL="$($env:DB_URL)?currentSchema=$schema"
    $env:SHUYU_TEST_SCHEMA=$schema
    $testSecret=$env:DB_PASSWORD
    $env:SHUYU_CATALOG_ENABLED='false'
    $env:SHUYU_MEDIA_ROOT="$PWD/.local/test-media/$schema"
    Write-Host "Test schema $schema"
}
if (!(Test-Path .local/m0-pass)) { [guid]::NewGuid().ToString("N") | Set-Content .local/m0-pass -Encoding ascii }
$env:M0_PASSWORD=(Get-Content .local/m0-pass -Raw).Trim()
$env:API_PORT="18080"
$env:API_BIND="127.0.0.1"
$env:SPRING_PROFILES_ACTIVE="local"
$env:NUXT_API_ORIGIN="http://127.0.0.1:18080"
$env:NITRO_HOST="127.0.0.1"
$env:NITRO_PORT="3000"
$api=$null
$web=$null
try {
    $api=Start-Process -FilePath "$env:JAVA_HOME/bin/java.exe" -ArgumentList "-jar","backend/api/target/api-0.1.0.jar" -WindowStyle Hidden -PassThru -RedirectStandardOutput ".local/api.out" -RedirectStandardError ".local/api.err"
    Wait-ServiceHttp "$env:NUXT_API_ORIGIN/actuator/health" $api
    if ($Seed -or $Test) {
        $saved=$env:PGPASSWORD
        $previousOptions=$env:PGOPTIONS
        try {
            if ($Test) {$env:PGOPTIONS="-c search_path=$schema"}
            $env:PGPASSWORD=$env:DB_PASSWORD
            $env:PGCLIENTENCODING="UTF8"
            & psql -X -w -h 127.0.0.1 -p 55438 -U shuyu -d shuyu -v ON_ERROR_STOP=1 -f ops/fixtures/m0.sql -f ops/fixtures/m1.sql
            Assert-Result "fixture import"
            if ($Baseline) {
                & psql -X -w -h 127.0.0.1 -p 55438 -U shuyu -d shuyu -v ON_ERROR_STOP=1 -f ops/fixtures/baseline.sql
                Assert-Result "baseline fixture"
            }
        } finally { $env:PGPASSWORD=$saved; $env:PGOPTIONS=$previousOptions }
    }
    $env:DB_PASSWORD=$null
    $env:M0_PASSWORD=$null
    $web=Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList "frontend/web/.output/server/index.mjs" -WindowStyle Hidden -PassThru -RedirectStandardOutput ".local/web.out" -RedirectStandardError ".local/web.err"
    Wait-ServiceHttp "http://127.0.0.1:3000/" $web
    Write-Host "Shuyu M7 ready at http://127.0.0.1:3000/ (Ctrl+C to stop Web and API)"
    if ($Test) {
        $env:M0_PASSWORD=(Get-Content .local/m0-pass -Raw).Trim()
        if ($Baseline) { node tests/e2e/baseline.cjs } else { pnpm test:e2e }
        Assert-Result "browser tests"
    } else {
        while (!$api.HasExited -and !$web.HasExited) { Start-Sleep -Seconds 2 }
        throw "Service exited. Check .local/*.err"
    }
} finally {
    foreach ($service in $web,$api) {
        if ($service -and !$service.HasExited) { Stop-Process -InputObject $service; $service.WaitForExit() }
    }
    if ($Test -and !$KeepTestData -and $schema -cmatch '^test_ci_[0-9a-f]{12}$') {
        # Only the schema just created by this invocation. No credentials reach Nitro.
        $saved=$env:PGPASSWORD
        try {
            $env:PGPASSWORD=$testSecret
            & psql -X -w -h 127.0.0.1 -p 55438 -U shuyu -d shuyu -v ON_ERROR_STOP=1 -c "SET client_min_messages=warning; DROP SCHEMA $schema CASCADE"
            Assert-Result "remove isolated test schema"
            $parent=[IO.Path]::GetFullPath((Join-Path $PWD '.local/test-media'))
            $folder=Join-Path $parent $schema
            if (Test-Path -LiteralPath $folder) {
                $item=Get-Item -LiteralPath $folder
                if($item.Parent.FullName -ne $parent -or $item.Name -cne $schema -or $item.LinkType -or $item.Parent.LinkType){
                    throw 'Unexpected media directory'
                }
                Remove-Item -LiteralPath $item.FullName -Recurse -Force
            }
        } finally { $env:PGPASSWORD=$saved }
    }
}
