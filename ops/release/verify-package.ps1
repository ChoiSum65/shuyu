param(
    [ValidatePattern('^M[67]-\d{8}T\d{6}Z$')][string]$BuildId,
    [switch]$RequireClean
)
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '../..')
if(!$BuildId){$BuildId=(Get-Content .local/M7-release -Raw).Trim()}
if($BuildId -cnotmatch '^M[67]-\d{8}T\d{6}Z$'){throw 'Invalid build ID'}
$root=Join-Path $PWD ".local/releases/$BuildId"
$meta=Get-Content -LiteralPath "$root/manifest.json" -Raw | ConvertFrom-Json
if ($meta.build -cne $BuildId -or $meta.bundleSha256 -ne (Get-FileHash "$root/SHA256SUMS").Hash -or
    $meta.apiSha256 -ne (Get-FileHash "$root/api.jar").Hash -or
    $meta.sourceSha256 -ne (Get-FileHash "$root/SOURCE").Hash) {throw 'Manifest mismatch'}
if($RequireClean){
    $head=git rev-parse --verify HEAD
    if($LASTEXITCODE -or !$head -or $meta.dirty -or $meta.commit -ne $head -or (git status --porcelain)) {
        throw 'A clean build from the checked out commit is required'
    }
}
$all=Get-ChildItem -LiteralPath $root -Force -Recurse
if($all | Where-Object LinkType){throw 'Linked files are not accepted'}
$expected=@{}
foreach($line in (Get-Content -LiteralPath "$root/SHA256SUMS")){
    if ($line -notmatch '^([a-f0-9]{64})  (api\.jar|web/.+)$'){throw 'Unexpected entry'}
    $hash=$Matches[1]
    $name=$Matches[2]
    if($expected.ContainsKey($name) -or $name -match '(^|/)(\.\.?|\.env[^/]*|\.local|\.git|\.agents|\.secrets|fixtures|test-results)(/|$)|[\\:]|\.(sql|pem|pfx|key|p12|ppk|clixml|dump|local\.md)$'){throw 'Unsafe file name'}
    $expected[$name]=$hash
}
if($expected.Count -ne $meta.files -or !$expected.ContainsKey('web/server/index.mjs') -or !$expected.ContainsKey('api.jar')){throw 'Incomplete release'}
foreach($file in ($all | Where-Object { !$_.PSIsContainer })){
    $rel=[IO.Path]::GetRelativePath($root,$file.FullName).Replace('\','/')
    if($rel -cin 'manifest.json','SOURCE','SHA256SUMS'){continue}
    if(!$expected.ContainsKey($rel) -or $expected[$rel] -ne (Get-FileHash -LiteralPath $file.FullName).Hash){throw "Unverified file $rel"}
    $expected.Remove($rel)
}
if($expected.Count){throw 'Missing files'}
if ($meta.dirty -or !$meta.commit){Write-Warning 'Local validation only. Missing clean source commit.'}
Write-Output "$BuildId verified $($meta.files) files. SHA256 $($meta.bundleSha256)"
