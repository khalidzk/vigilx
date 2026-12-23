<#
.SYNOPSIS
  VigilX 性能探针：冷启动时间 + 进程树工作集（应用 + 其 WebView2 子进程）。
.DESCRIPTION
  启动模式（-Exe）：拉起应用，测量"进程启动 → 主窗口出现"耗时（-StartupRuns 轮，首轮单独报告），
    随后空闲 -IdleSeconds 秒，采样 -Samples 次进程树工作集。
  附加模式（-ProcessId 或 -ProcessName）：对已在运行的实例空闲采样（E2E 已建立 SSH 会话时用）。
  断言：工作集中位数 ≤ BudgetMb × (1 + TolerancePercent%)，否则退出码 1。-Out 写 JSON。
  口径（-Metric）：
    privateWorkingSet（默认）= 进程树各进程"私有工作集"之和（共享页只算一次，跨进程应用的标准口径）；
    workingSet = 进程树各进程 WorkingSet64 之和（含共享页重复计数，仅作参考一并输出）。
  不含被其它应用共享的 WebView2 实例（只统计本应用进程树的子孙进程）。
#>
param(
  [string]$Exe = '',
  [int]$ProcessId = 0,
  [string]$ProcessName = 'vigilx',
  [int]$StartupRuns = 0,
  [int]$IdleSeconds = 30,
  [int]$Samples = 5,
  [double]$BudgetMb = 120,
  [double]$TolerancePercent = 0,
  [ValidateSet('privateWorkingSet', 'workingSet')][string]$Metric = 'privateWorkingSet',
  [string]$Out = ''
)
$ErrorActionPreference = 'Stop'

function Get-TreeWorkingSet {
  param([int]$Root)
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
  $ids = [System.Collections.Generic.List[int]]::new()
  $queue = [System.Collections.Generic.Queue[int]]::new()
  $queue.Enqueue($Root)
  while ($queue.Count -gt 0) {
    $current = $queue.Dequeue()
    $ids.Add($current)
    foreach ($child in $all | Where-Object { $_.ParentProcessId -eq $current }) {
      $queue.Enqueue([int]$child.ProcessId)
    }
  }
  $procs = @(foreach ($id in $ids) { Get-Process -Id $id -ErrorAction SilentlyContinue })
  $perf = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $ids -contains [int]$_.IDProcess })
  $app = ($procs | Where-Object { $_.Id -eq $Root } | Measure-Object WorkingSet64 -Sum).Sum
  $web = ($procs | Where-Object { $_.ProcessName -eq 'msedgewebview2' } | Measure-Object WorkingSet64 -Sum).Sum
  $other = ($procs | Where-Object { $_.Id -ne $Root -and $_.ProcessName -ne 'msedgewebview2' } | Measure-Object WorkingSet64 -Sum).Sum
  # Win32_PerfFormattedData_PerfProc_Process.WorkingSetPrivate 的单位是字节
  $privateApp = ($perf | Where-Object { [int]$_.IDProcess -eq $Root } | Measure-Object WorkingSetPrivate -Sum).Sum
  $privateWeb = ($perf | Where-Object { $_.Name -like 'msedgewebview2*' } | Measure-Object WorkingSetPrivate -Sum).Sum
  $privateOther = ($perf | Where-Object { [int]$_.IDProcess -ne $Root -and $_.Name -notlike 'msedgewebview2*' } | Measure-Object WorkingSetPrivate -Sum).Sum
  [pscustomobject]@{
    appMb   = [math]::Round($app / 1MB, 1)
    webMb   = [math]::Round($web / 1MB, 1)
    otherMb = [math]::Round($other / 1MB, 1)
    totalMb = [math]::Round(($app + $web + $other) / 1MB, 1)
    privateAppMb   = [math]::Round($privateApp / 1MB, 1)
    privateWebMb   = [math]::Round($privateWeb / 1MB, 1)
    privateOtherMb = [math]::Round($privateOther / 1MB, 1)
    privateTotalMb = [math]::Round(($privateApp + $privateWeb + $privateOther) / 1MB, 1)
    processCount = $procs.Count
  }
}

function Measure-Startup {
  param([string]$Path)
  $watch = [System.Diagnostics.Stopwatch]::StartNew()
  $proc = Start-Process -FilePath $Path -PassThru
  $windowMs = $null
  while ($watch.ElapsedMilliseconds -lt 15000) {
    $proc.Refresh()
    if ($proc.HasExited) { throw "应用启动后即退出（exit $($proc.ExitCode)）" }
    if ($proc.MainWindowHandle -ne [IntPtr]::Zero) { $windowMs = $watch.ElapsedMilliseconds; break }
    Start-Sleep -Milliseconds 5
  }
  if ($null -eq $windowMs) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue; throw '15s 内主窗口未出现' }
  [pscustomobject]@{ pid = $proc.Id; windowMs = $windowMs; process = $proc }
}

function Median {
  param([double[]]$Values)
  $sorted = @($Values | Sort-Object)
  if ($sorted.Count -eq 0) { return 0 }
  $mid = [int][math]::Floor($sorted.Count / 2)
  if ($sorted.Count % 2 -eq 1) { return $sorted[$mid] }
  return ($sorted[$mid - 1] + $sorted[$mid]) / 2
}

$result = [ordered]@{
  mode = if ($Exe) { 'launch' } else { 'attach' }
  exe = $Exe
  capturedAt = (Get-Date).ToString('o')
  budgetMb = $BudgetMb
  tolerancePercent = $TolerancePercent
  metric = $Metric
}

$app = $null
$startupMs = @()
try {
  if ($Exe) {
    if (-not (Test-Path -LiteralPath $Exe)) { throw "二进制不存在：$Exe" }
    $Exe = (Resolve-Path -LiteralPath $Exe).ProviderPath
    for ($run = 1; $run -le [math]::Max($StartupRuns, 1); $run++) {
      $started = Measure-Startup -Path $Exe
      $startupMs += [int]$started.windowMs
      Write-Host ("[startup] run {0}: window after {1} ms" -f $run, $started.windowMs)
      if ($run -lt $StartupRuns) {
        Stop-Process -Id $started.process.Id -Force
        Start-Sleep -Milliseconds 1500
      } else {
        $app = $started.process
      }
    }
    if ($StartupRuns -eq 0) { $app = (Start-Process -FilePath $Exe -PassThru) }
  } else {
    if ($ProcessId -gt 0) {
      $app = Get-Process -Id $ProcessId -ErrorAction Stop
    } else {
      $instances = @(Get-Process -Name $ProcessName -ErrorAction SilentlyContinue)
      if ($instances.Count -ne 1) { throw "按名称 $ProcessName 找到 $($instances.Count) 个实例，需恰好 1 个（或改用 -ProcessId）" }
      $app = $instances[0]
    }
  }

  Write-Host ("[idle] waiting {0}s (pid {1})" -f $IdleSeconds, $app.Id)
  Start-Sleep -Seconds $IdleSeconds
  $memorySamples = @()
  for ($i = 1; $i -le $Samples; $i++) {
    $tree = Get-TreeWorkingSet -Root $app.Id
    $memorySamples += $tree
    Write-Host ("[sample {0}/{1}] private: app={2} webview2={3} other={4} total={5} MB | working-set sum: {6} MB (processes={7})" -f $i, $Samples, $tree.privateAppMb, $tree.privateWebMb, $tree.privateOtherMb, $tree.privateTotalMb, $tree.totalMb, $tree.processCount)
    if ($i -lt $Samples) { Start-Sleep -Seconds 2 }
  }
  $metricField = if ($Metric -eq 'workingSet') { 'totalMb' } else { 'privateTotalMb' }
  $median = Median -Values ([double[]]($memorySamples | ForEach-Object { $_.$metricField }))
  $max = ($memorySamples | Measure-Object $metricField -Maximum).Maximum
  $limit = $BudgetMb * (1 + $TolerancePercent / 100)
  $pass = $median -le $limit
  $result.startupMs = [ordered]@{ runs = @($startupMs); first = ($startupMs | Select-Object -First 1); median = (Median -Values ([double[]]$startupMs)); max = ($startupMs | Measure-Object -Maximum).Maximum }
  $result.memoryMb = [ordered]@{ samples = @($memorySamples); median = [math]::Round($median, 1); max = [math]::Round($max, 1); limit = [math]::Round($limit, 1); pass = $pass }
  $result.pass = $pass
} finally {
  if ($Exe -and $app -and -not $app.HasExited) { Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue }
}

$json = $result | ConvertTo-Json -Depth 6
if ($Out) {
  $outDir = Split-Path -Parent $Out
  if ($outDir -and -not (Test-Path -LiteralPath $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }
  Set-Content -LiteralPath $Out -Value $json -Encoding UTF8
}
Write-Host $json
if (-not $result.pass) {
  Write-Host ("mem-probe FAILED: {0} 中位数 {1} MB 超过预算 {2} MB" -f $Metric, $result.memoryMb.median, $result.memoryMb.limit) -ForegroundColor Red
  exit 1
}
Write-Host ("mem-probe passed: {0} 中位数 {1} MB ≤ {2} MB（工作集合计参考 {3} MB）" -f $Metric, $result.memoryMb.median, $result.memoryMb.limit, $result.memoryMb.samples[0].totalMb) -ForegroundColor Green
exit 0
