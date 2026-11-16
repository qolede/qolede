# 【追加 0.802】見本のうち JPEG XR (WPF の WmpBitmapEncoder) と HEIC (Windows の HEIF 画像拡張・HEVC ビデオ拡張) を作る。
#   powershell.exe -NoProfile -File make-win.ps1 <フォルダー>     (Windows PowerShell 5.1。src.bmp を元にする)
param([string]$dir)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore, WindowsBase
$src = Join-Path $dir 'sample.bmp'
$fs = [IO.File]::OpenRead($src)
$dec = New-Object System.Windows.Media.Imaging.BmpBitmapDecoder($fs, 'PreservePixelFormat', 'OnLoad')
$frame = $dec.Frames[0]
$fs.Close()
# JPEG XR (可逆にしない。画質 0.9)
$enc = New-Object System.Windows.Media.Imaging.WmpBitmapEncoder
$enc.ImageQualityLevel = 0.9
$enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($frame))
$out = [IO.File]::Create((Join-Path $dir 'sample.jxr'))
$enc.Save($out); $out.Close()

# HEIC (WinRT の BitmapEncoder.HeifEncoderId)
[void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapEncoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function Await($op, [Type]$t) { $task = $asTaskGeneric.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }
function AwaitAction($op) { $task = $asTaskAction.Invoke($null, @($op)); $task.Wait(-1) | Out-Null }

$w = $frame.PixelWidth; $h = $frame.PixelHeight
$conv = New-Object System.Windows.Media.Imaging.FormatConvertedBitmap($frame, [System.Windows.Media.PixelFormats]::Bgra32, $null, 0)
$px = New-Object byte[] ($w * $h * 4)
$conv.CopyPixels($px, $w * 4, 0)
$mem = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
$henc = Await ([Windows.Graphics.Imaging.BitmapEncoder]::CreateAsync([Windows.Graphics.Imaging.BitmapEncoder]::HeifEncoderId, $mem)) ([Windows.Graphics.Imaging.BitmapEncoder])
$henc.SetPixelData([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore, $w, $h, 96, 96, $px)
AwaitAction ($henc.FlushAsync())
$size = $mem.Size
$mem.Seek(0)
$reader = New-Object Windows.Storage.Streams.DataReader($mem.GetInputStreamAt(0))
[void](Await ($reader.LoadAsync([uint32]$size)) ([uint32]))
$bytes = New-Object byte[] $size
$reader.ReadBytes($bytes)
[IO.File]::WriteAllBytes((Join-Path $dir 'sample.heic'), $bytes)
Get-ChildItem $dir | ForEach-Object { "{0} {1}" -f $_.Name, $_.Length }
