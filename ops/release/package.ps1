param([ValidateSet('M6','M7')][string]$Stage='M7')
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '../..')
. "$PSScriptRoot/../dev-env.ps1"
$id=$Stage+'-'+[datetime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
$dest=Join-Path $PWD ".local/releases/$id"
if(Test-Path $dest){throw 'Release already exists'}
New-Item -ItemType Directory -Path $dest |Out-Null
Copy-Item -LiteralPath backend/api/target/api-0.1.0.jar "$dest/api.jar"
Copy-Item -LiteralPath frontend/web/.output "$dest/web" -Recurse -Force
if(!(Test-Path "$dest/web/server/index.mjs")){throw 'Web build missing'}
$files=Get-ChildItem "$dest" -Recurse -Force -File|Sort-Object FullName|ForEach-Object {
    $file=[IO.Path]::GetRelativePath($dest,$_.FullName).Replace('\','/')
    if($file -match '(^|/)(\.env(\.[^/]+)?|\.local|\.agents|\.secrets|fixtures|test-results)(/|$)|\.(sql|pfx|pem|dump|key|ppk|p12|clixml|local\.md)$'){throw "Unexpected file $file"}
    (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash+'  '+$file
}
$files |Set-Content "$dest/SHA256SUMS" -Encoding utf8
$head=git rev-parse --verify HEAD 2>$null
$source=git -c core.quotepath=false ls-files -co --exclude-standard -- frontend backend packages ops tests package.json pnpm-lock.yaml pnpm-workspace.yaml |Sort-Object -Unique|ForEach-Object {
    (Get-FileHash -LiteralPath $_).Hash+'  '+$_
  }
if(!$source){throw 'Missing sources'}
$source|Set-Content "$dest/SOURCE" -Encoding utf8
$manifest=[ordered]@{
  build=$id; commit=$head; dirty=[bool](git status --porcelain); sourceSha256=(Get-FileHash "$dest/SOURCE").Hash
  bundleSha256=(Get-FileHash "$dest/SHA256SUMS").Hash; apiSha256=(Get-FileHash "$dest/api.jar").Hash
  files=$files.Count; mpContract=((Get-Content packages/contracts/miniprogram.yaml|Select-String '^  version:').Line.Split(':')[-1]).Trim(); contract=((Get-Content packages/contracts/openapi.yaml|Select-String '^  version:').Line.Split(':')[-1]).Trim()
  migrations=@(Get-ChildItem backend/api/src/main/resources/db/migration/*.sql|Sort-Object Name|ForEach-Object {$_.Name})
  runtime=@{java=(& "$env:JAVA_HOME/bin/javac" -version);node=(node -v);pnpm=(pnpm -v);postgres=(psql --version);nuxt=(Get-Content "$dest/web/nitro.json" -Raw|ConvertFrom-Json).framework.version}
}
$manifest|ConvertTo-Json -Depth 4|Set-Content "$dest/manifest.json" -Encoding utf8
Set-Content ".local/$Stage-release" $id
Write-Output "$id $($manifest.bundleSha256)"
