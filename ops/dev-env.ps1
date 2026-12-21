# PowerShell 7. Import from the repository root with . .\ops\dev-env.ps1
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
foreach ($relativeBin in '.local/node24/node_modules/node-win-x64/bin','.local/pnpm/node_modules/.bin') {
    $runtimeBin = Join-Path $projectRoot $relativeBin
    if ((Test-Path -LiteralPath $runtimeBin) -and ($env:Path.Split(';') -notcontains $runtimeBin)) {
        $env:Path="$runtimeBin;$env:Path"
    }
}
$env:MAVEN_USER_HOME=Join-Path $projectRoot '.local/maven'
$env:NUXT_TELEMETRY_DISABLED='1'
if(Test-Path "$projectRoot/.local/pw") { $env:PLAYWRIGHT_BROWSERS_PATH="$projectRoot/.local/pw" }
$jdkFile=Join-Path $projectRoot '.local/java-home'
if($env:JAVA21_HOME){ $env:JAVA_HOME=$env:JAVA21_HOME }
elseif(Test-Path -LiteralPath $jdkFile){ $env:JAVA_HOME=(Get-Content -LiteralPath $jdkFile -Raw).Trim() }
if((Test-Path "$env:JAVA_HOME/bin/javac.exe") -and ($env:Path.Split(';') -notcontains "$env:JAVA_HOME/bin")){
    $env:Path="$env:JAVA_HOME/bin;$env:Path"
}
