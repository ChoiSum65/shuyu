# PowerShell 7, loopback laboratory only. No user-supplied database names.
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '../..')
$token=[guid]::NewGuid().ToString('N').Substring(0,12)
$source="m7src_$token"
$target="m7dst_$token"
$dir=Join-Path $PWD ".local/drills/$token"
New-Item -ItemType Directory "$dir/live","$dir/backup" |Out-Null
Write-Host "Lab $token"
$record=[ordered]@{started=[datetime]::UtcNow.ToString('o');localOnly=$true;lab=$token}
$pg=@('-w','-h','127.0.0.1','-p','55438')
$login='T7'+[guid]::NewGuid().ToString('N').Substring(0,16)
$secret=(Get-Content .local/db-app-password -Raw).Trim()
$env:PGOPTIONS=$null
function Assert-Native { if($LASTEXITCODE){throw "Command failed ($LASTEXITCODE)"} }
function Read-Release($stage){
    $id=(Get-Content ".local/$stage-release" -Raw).Trim()
    if($id -notmatch "^$stage-\d{8}T\d{6}Z$"){throw 'Invalid build ID'}
    $root=".local/releases/$id"
    $meta=Get-Content "$root/manifest.json" -Raw|ConvertFrom-Json
    if($meta.build -ne $id -or (Get-FileHash "$root/SHA256SUMS").Hash -ne $meta.bundleSha256){throw 'Bad manifest'}
    $files=Get-Content "$root/SHA256SUMS"
    if($files.Count -ne $meta.files -or (Get-ChildItem "$root/web" -Recurse -File -Force).Count+1 -ne $meta.files){throw 'Bad file count'}
    foreach($line in $files){
        $digest,$path=$line -split '  ',2
        if($path -notmatch '^(api\.jar|web/.*)$' -or $path -match '(^|/)\.\.(/|$)|\\|:' -or
           (Get-FileHash -LiteralPath "$root/$path").Hash -ne $digest){throw "Bad digest: $path"}
    }
    $record[$stage]=$meta
    return $id
}
function Invoke-LabSql($db,$query){
    if($db -notin $source,$target){throw 'Not an isolated database'}
    $env:PGPASSWORD=$secret
    try {
        $query|psql @pg -U shuyu -d $db -X -qAt -v ON_ERROR_STOP=1
        Assert-Native
    }finally{$env:PGPASSWORD=$null}
}
function Wait-Ready($url,$child){
    for($i=0;$i -lt 50;$i++){
        if($child.HasExited){throw "Service stopped. Check $dir"}
        try { if((Invoke-WebRequest $url -TimeoutSec 2 -UseBasicParsing).StatusCode -eq 200){return} }
        catch {Start-Sleep -Milliseconds 700}
    }
    throw 'Timeout'
}
function Get-Signal($name){
    $m=Invoke-RestMethod "http://127.0.0.1:18087/actuator/metrics/$name"
    if(!$m.measurements.Count -or $null -eq $m.measurements[0].value){throw "Missing $name"}
    return [double]$m.measurements[0].value
}
function Invoke-Stage($step,$id,$db,$media){
    $api=$web=$null
    $watch=[Diagnostics.Stopwatch]::StartNew()
    $env:SPRING_PROFILES_ACTIVE=if($step -eq 'seed'){'staging'}else{'production'}
    $env:SHUYU_R10_ENABLED=if($step -eq 'rollback'){'false'}else{'true'}
    $env:SHUYU_BUILD_ID=$id
    $env:SHUYU_MEDIA_ROOT="$dir/$media"
    $env:DB_URL="jdbc:postgresql://127.0.0.1:55438/$db"
    $env:DB_USER='shuyu'
    $env:DB_PASSWORD=$secret
    try {
        $api=Start-Process "$env:JAVA_HOME/bin/java.exe" -ArgumentList "-jar",".local/releases/$id/api.jar" -WindowStyle Hidden -PassThru -RedirectStandardOutput "$dir/$step-api.log" -RedirectStandardError "$dir/$step-api.err"
        $env:DB_PASSWORD=$null
        Wait-Ready "$env:NUXT_API_ORIGIN/actuator/health" $api
        if($step -ne 'rollback'){
            for($i=0;$i -lt 25 -and (Get-Signal 'shuyu.scan.success.epoch') -le 0;$i++){Start-Sleep -Milliseconds 200}
            if((Get-Signal 'shuyu.scan.success.epoch') -le 0){throw 'No successful startup sweep'}
        }
        if($step -eq 'verify'){
            # Observe the scheduler before any business traffic or Web startup.
            $timers=Invoke-LabSql $db @'
select (select count(*) from circulation_cycle where close_reason='EXPIRED' and closed_at=invited_at+interval '48 hours'),
(select count(*) from reader where grace_processed_at=queue_paused_at+interval '168 hours'),
(select count(*) from queue_entry where left_reason='GRACE'),
(select count(*) from delivery where automatic and confirmed_at=delivered_at+interval '360 hours');
'@
            if($timers -ne '1|1|1|1'){throw "Clock checks $timers"}
            $record.deadlinesBeforeTraffic=$timers
        }
        $web=Start-Process (Get-Command node.exe).Source -ArgumentList ".local/releases/$id/web/server/index.mjs" -WindowStyle Hidden -PassThru -RedirectStandardOutput "$dir/$step-web.log" -RedirectStandardError "$dir/$step-web.err"
        Wait-Ready 'http://127.0.0.1:3007/' $web
        $env:LAB_LOGIN=$login
        try{
            $result=node tests/release/drill.cjs $step $dir
            Assert-Native
        }finally{$env:LAB_LOGIN=$null}
        Write-Host $result
        if($step -ne 'rollback'){
            $trace=($result -split 'request=')[-1]
            if(!(Select-String -Path "$dir/$step-api.log" -SimpleMatch $trace -Quiet)){throw 'Request not traced'}
        }
        if($step -eq 'verify'){
            $signals=[ordered]@{}
            foreach($k in 'shuyu.scan.success.epoch','shuyu.scan.failures.consecutive','shuyu.scan.pending','shuyu.scan.overdue.seconds','shuyu.backup.age.seconds','shuyu.media.failures','hikaricp.connections.active','http.server.requests'){
                $signals[$k]=Get-Signal $k
            }
            if($signals['shuyu.scan.pending'] -ne 0 -or $signals['shuyu.backup.age.seconds'] -lt 0 -or $signals['shuyu.media.failures'] -lt 1){throw 'Metric mismatch'}
            $record.metrics=$signals
        }
        $record[$step]=@{r10=$env:SHUYU_R10_ENABLED;result=$result;elapsedMs=$watch.ElapsedMilliseconds}
    }finally{
        foreach($child in $web,$api){
            if($child -and !$child.HasExited){Stop-Process -InputObject $child; $child.WaitForExit()}
        }
        $env:DB_PASSWORD=$null
    }
}

foreach($port in 3007,18087){
    if([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains $port){throw 'Lab port busy'}
}
$current=Read-Release 'M7'
$previous=Read-Release 'M6'
$env:M0_PASSWORD=$env:SHUYU_TEST_SCHEMA=$null
$env:SHUYU_BACKUP_MARKER="$dir/backup/complete"
$env:SHUYU_CATALOG_ENABLED='false'
$env:SHUYU_PASSWORD_STRICT=$env:SHUYU_R10_ENABLED='true'
$env:API_PORT='18087'
$env:API_BIND=$env:NITRO_HOST='127.0.0.1'
$env:NITRO_PORT='3007'
$env:NUXT_API_ORIGIN='http://127.0.0.1:18087'
$env:PGPASSWORD=(Get-Content .local/pg-password -Raw).Trim()
try {
    foreach($database in $source,$target){
        createdb @pg -U local_owner -O shuyu $database
        Assert-Native
    }
}finally{$env:PGPASSWORD=$null}
Invoke-Stage seed $current $source live
$summary=@'
select (select max(version) from flyway_schema_history where success),
(select count(*) from reader),(select count(*) from book_copy),
(select count(*) from queue_entry where left_at is null),
(select count(*) from cycle_address),(select count(*) from archive_log),
(select count(*) from copy_photo);
'@
$record.original=Invoke-LabSql $source $summary
$env:PGPASSWORD=$secret
$dump="$dir/backup/frozen.dump"
try{
    pg_dump @pg -U shuyu -Fc --no-owner --no-acl --exclude-table-data=public.spring_session --exclude-table-data=public.spring_session_attributes -d $source -f $dump
    Assert-Native
    Copy-Item "$dir/live" "$dir/backup/media" -Recurse
    $record.dumpSha256=(Get-FileHash $dump).Hash
    Set-Content $env:SHUYU_BACKUP_MARKER $record.dumpSha256
    $timer=[Diagnostics.Stopwatch]::StartNew()
    pg_restore @pg -U shuyu --no-owner --no-acl --exit-on-error --single-transaction -d $target $dump
    Assert-Native
    Copy-Item "$dir/backup/media" "$dir/restored" -Recurse
}finally{$env:PGPASSWORD=$null}
$record.restored=Invoke-LabSql $target $summary
$record.sessions=[int](Invoke-LabSql $target 'select count(*) from spring_session')
if($record.restored -ne $record.original -or $record.sessions -ne 0){throw 'Recovery mismatch'}
$photos=Get-ChildItem "$dir/live" -File
if($photos.Count -lt 2){throw 'No image pair'}
foreach($photo in $photos){
    if((Get-FileHash $photo.FullName).Hash -ne (Get-FileHash "$dir/restored/$($photo.Name)").Hash){throw 'Bad picture'}
}
$record.restoredImages=$photos.Count
$record.restoreMs=$timer.ElapsedMilliseconds
Invoke-Stage rollback $previous $target restored
Invoke-LabSql $target @'
begin;
update queue_entry set joined_at=joined_at-interval '20 days' where left_at is null;
update circulation_cycle set invited_at=now()-interval '49 hours' where closed_at is null and accepted_at is null;
update reader set queue_paused_at=now()-interval '169 hours' where queue_paused_at is not null and grace_processed_at is null;
update delivery set delivered_at=now()-interval '361 hours' where confirmed_at is null;
commit;
'@
Invoke-Stage verify $current $target restored
if(Select-String -Path "$dir/*.log","$dir/*.err" -Pattern '@example\.test|10000000001|验收专用合成路|SHUYU=|password_hash=|x-csrf-token:|\$argon2' -Quiet){throw 'Sensitive log pattern'}
$data=Get-Content "$dir/synthetic.json" -Raw|ConvertFrom-Json
$record.uploadMs=$data.uploadMs
$record.disabledLookupMs=$data.disabledLookupMs
if(Select-String -Path "$dir/*.log","$dir/*.err" -Pattern $login,$secret -SimpleMatch -Quiet){throw 'Credential in logs'}
$record.logCheck='passed'
$record.finished=[datetime]::UtcNow.ToString('o')
$record|ConvertTo-Json -Depth 7|Set-Content "$dir/report.json" -Encoding utf8
Write-Host "Verified $dir/report.json"
