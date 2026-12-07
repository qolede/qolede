# 21 回目のレビュー: 表示形式 (書式) ごとの Excel のセルの見え方 (.Text) を集める。読むのは cases.json、書くのは excel-out.tsv (UTF-8)
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$cases = Get-Content -Raw -Encoding UTF8 (Join-Path $dir 'cases.json') | ConvertFrom-Json
$xl = New-Object -ComObject Excel.Application
$xl.Visible = $false; $xl.DisplayAlerts = $false
try {
  $wb = $xl.Workbooks.Add(); $ws = $wb.Worksheets.Item(1)
  $out = New-Object System.Collections.Generic.List[string]
  $out.Add("ver`t" + $xl.Version + "`t" + $xl.International(1))
  $nf = $cases.fmts.Count; $nv = $cases.vals.Count
  for ($i = 0; $i -lt $nf; $i++) {
    $col = $i + 1
    $ws.Columns.Item($col).ColumnWidth = 120
    $rng = $ws.Range($ws.Cells.Item(1, $col), $ws.Cells.Item($nv, $col))
    $err = ''
    try { $rng.NumberFormat = [string]$cases.fmts[$i] } catch { $err = $_.Exception.Message }
    for ($j = 0; $j -lt $nv; $j++) {
      $c = $ws.Cells.Item($j + 1, $col)
      $v = $cases.vals[$j]
      if ($v -is [string]) { $c.Value2 = [string]$v } else { $c.Value2 = [double]$v }
      $t = if ($err) { 'ERR ' + $err } else { [string]$c.Text }
      $out.Add("$i`t$j`t" + ($t -replace "`t", '\t' -replace "`r?`n", '\n'))
    }
  }
  [System.IO.File]::WriteAllLines((Join-Path $dir 'excel-out.tsv'), $out, (New-Object System.Text.UTF8Encoding($false)))
  $raw = [System.IO.File]::ReadAllBytes((Join-Path $dir 'excel-out.tsv'))
  $ms = New-Object System.IO.MemoryStream
  $gz = New-Object System.IO.Compression.GZipStream($ms, [System.IO.Compression.CompressionLevel]::Optimal)
  $gz.Write($raw, 0, $raw.Length); $gz.Close()
  [System.IO.File]::WriteAllText((Join-Path $dir 'excel-out.b64.txt'), [Convert]::ToBase64String($ms.ToArray()))
} finally { $wb.Close($false); $xl.Quit(); [System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl) | Out-Null }
'done'
