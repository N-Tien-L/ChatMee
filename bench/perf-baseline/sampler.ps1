# Resource sampler: app JVM CPU/RSS (by pid) + redis/mongo container CPU% / mem (docker stats). 2-3 s cadence.
# Usage: powershell -File sampler.ps1 -AppPid 40576 -Redis <name> -Mongo <name> -Out results\res-X.csv -Seconds 70
param([int]$AppPid, [string]$Redis, [string]$Mongo, [string]$Out, [int]$Seconds = 60)
$cpus = [Environment]::ProcessorCount
"epoch_ms,jvm_cpu_s,jvm_ws_mb,jvm_threads,sys_cpu_pct,redis_cpu_pct,redis_mem_mb,mongo_cpu_pct,mongo_mem_mb" | Out-File $Out -Encoding ascii
$end = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $end) {
  $p = Get-Process -Id $AppPid -ErrorAction SilentlyContinue
  $sys = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
  $st = docker stats --no-stream --format "{{.Name}},{{.CPUPerc}},{{.MemUsage}}" $Redis $Mongo
  $r = ($st | Where-Object { $_ -like "$Redis*" }) -split ','
  $m = ($st | Where-Object { $_ -like "$Mongo*" }) -split ','
  $mem = { param($s) [double](($s -split '/')[0].Trim() -replace 'MiB','' -replace 'GiB','000') }
  $line = "{0},{1:N2},{2:N0},{3},{4},{5},{6},{7},{8}" -f [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(), $p.TotalProcessorTime.TotalSeconds, ($p.WorkingSet64/1MB), $p.Threads.Count, $sys, ($r[1] -replace '%',''), (& $mem $r[2]), ($m[1] -replace '%',''), (& $mem $m[2])
  $line | Out-File $Out -Append -Encoding ascii
}
