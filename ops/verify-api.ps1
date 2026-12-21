param([switch]$Offline)
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
. "$PSScriptRoot/dev-env.ps1"
if (!(Test-Path "$env:JAVA_HOME/bin/javac.exe") -or (& "$env:JAVA_HOME/bin/javac.exe" -version) -notmatch 'javac 21\.') {
    throw 'Set JAVA21_HOME or JAVA_HOME to a JDK 21 installation'
}
# Restore environment immediately. Maven integration tests read the ignored local credential file.
$previous=@($env:DB_URL,$env:DB_USER,$env:DB_PASSWORD)
try {
    & "$PSScriptRoot/local-db.ps1"
    if ($env:DB_URL -ne 'jdbc:postgresql://127.0.0.1:55438/shuyu') { throw 'Wrong DB' }
} finally {
    $env:DB_URL,$env:DB_USER,$env:DB_PASSWORD=$previous
}
$options = @('-s','ops/maven-settings.xml',"-Dmaven.repo.local=$PWD/.local/m2",'-f','backend/api/pom.xml','-B','-ntp')
if ($Offline) { $options += '-o' }
& .\backend\api\mvnw.cmd @options verify
if ($LASTEXITCODE -ne 0) {throw 'Maven verify failed'}
