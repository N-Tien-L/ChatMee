# Resource sampler: app JVM CPU/RSS (by pid) + redis/mongo container CPU% / mem (docker stats). 2-3 s cadence.
# Usage: powershell -File sampler.ps1 -AppPid 40576 -Redis <name> -Mongo <name> -Out results\res-X.csv -Seconds 70
param([int]$AppPid, [string]$Redis, [string]$Mongo, [string]$Out, [int]$Seconds = 60)
$cpus = [Environment]::ProcessorCount
"epoch_ms,jvm_cpu_s,jvm_ws_mb,jvm_threads,sys_cpu_pct,redis_cpu_pct,redis_mem_mb,mongo_cpu_pct,mongo_mem_mb" | Out-File $Out -Encoding ascii
$end = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $end) {
  $p = Get-Process -Id $AppPid -ErrorAction SilentlyContinue
  if ($null -eq $p) { Write-Warning "app process $AppPid is gone; sampler stops"; break }
  $sys = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
  $st = docker stats --no-stream --format "{{.Name}},{{.CPUPerc}},{{.MemUsage}}" $Redis $Mongo
  $r = ($st | Where-Object { $_ -like "$Redis*" }) -split ','
  $m = ($st | Where-Object { $_ -like "$Mongo*" }) -split ','
  # docker stats prints e.g. "512KiB / 7.6GiB", "1.5GiB / 7.6GiB" or "12MB / 1GB"; convert the used part to MiB.
  $mem = {
    param($s)
    $used = ($s -split '/')[0].Trim()
    if ($used -notmatch '^([\d.]+)\s*([KMGT]?i?B)$') { return '' }
    $mult = @{ 'B' = 1/1MB; 'KiB' = 1/1024; 'kB' = 1000/1MB; 'MiB' = 1; 'MB' = 1e6/1MB; 'GiB' = 1024; 'GB' = 1e9/1MB; 'TiB' = 1024*1024; 'TB' = 1e12/1MB }
    [math]::Round([double]$Matches[1] * $mult[$Matches[2]], 1)
  }
  $line = "{0},{1:F2},{2:F0},{3},{4},{5},{6},{7},{8}" -f [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(), $p.TotalProcessorTime.TotalSeconds, ($p.WorkingSet64/1MB), $p.Threads.Count, $sys, ($r[1] -replace '%',''), (& $mem $r[2]), ($m[1] -replace '%',''), (& $mem $m[2])
  $line | Out-File $Out -Append -Encoding ascii
}
