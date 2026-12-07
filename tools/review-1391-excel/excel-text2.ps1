# 21 回目のレビュー (2 回目): cases2.xlsx (書式はファイルに書いたまま) を Excel で開き、セルの見え方 (.Text) を excel-out2.tsv (UTF-8) に書く。
# 使い方: powershell -NoProfile -ExecutionPolicy Bypass -File excel-text2.ps1 <書き出すフォルダ>
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$outDir = if ($args.Count -gt 0) { (Resolve-Path $args[0]).Path } else { $here }
$cases = Get-Content -Raw -Encoding UTF8 (Join-Path $here 'cases2.json') | ConvertFrom-Json
$xl = New-Object -ComObject Excel.Application
$xl.Visible = $false; $xl.DisplayAlerts = $false
$wb = $null
try {
  $wb = $xl.Workbooks.Open((Join-Path $here 'cases2.xlsx'), 0, $true)
  $ws = $wb.Worksheets.Item(1)
  $out = New-Object System.Collections.Generic.List[string]
  $out.Add("ver`t" + $xl.Version + "`t" + $xl.International(1))
  $nf = $cases.fmts.Count; $nv = $cases.vals.Count
  for ($i = 0; $i -lt $nf; $i++) {
    for ($j = 0; $j -lt $nv; $j++) {
      $c = $ws.Cells.Item($j + 1, $i + 1)
      $t = [string]$c.Text
      $out.Add("$i`t$j`t" + ($t -replace "`t", '\t' -replace "`r?`n", '\n'))
    }
  }
  [System.IO.File]::WriteAllLines((Join-Path $outDir 'excel-out2.tsv'), $out, (New-Object System.Text.UTF8Encoding($false)))
} finally { if ($wb) { $wb.Close($false) }; $xl.Quit(); [System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl) | Out-Null }
'done'
