param(
    [Parameter(Mandatory=$true)]
    [string]$InputDir,
    [Parameter(Mandatory=$false)]
    [string]$PageNumsCsv = ''
)

$ErrorActionPreference = 'Stop'

# Ensure UTF-8 stdout so special characters never break JSON
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime

# Load required WinRT types
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Storage.FileAccessMode, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime]

# Pre-build generic AsTask methods once for maximum speed
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

$asTaskStorageFile = $asTaskGeneric.MakeGenericMethod([Windows.Storage.StorageFile])
$asTaskStream      = $asTaskGeneric.MakeGenericMethod([Windows.Storage.Streams.IRandomAccessStream])
$asTaskDecoder     = $asTaskGeneric.MakeGenericMethod([Windows.Graphics.Imaging.BitmapDecoder])
$asTaskBitmap      = $asTaskGeneric.MakeGenericMethod([Windows.Graphics.Imaging.SoftwareBitmap])
$asTaskOcr         = $asTaskGeneric.MakeGenericMethod([Windows.Media.Ocr.OcrResult])

function Await-Method($Method, $WinRtTask) {
    $netTask = $Method.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

$ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()

if ($null -eq $ocrEngine) {
    Write-Output (ConvertTo-Json @{ success = $false; error = 'Windows OCR engine unavailable' } -Compress)
    exit 1
}

$allowedNums = $null
if (-not [string]::IsNullOrWhiteSpace($PageNumsCsv)) {
    $allowedNums = @{}
    foreach ($tok in ($PageNumsCsv -split ',')) {
        $trimmed = $tok.Trim()
        if ($trimmed -match '^\d+$') {
            $allowedNums[[int]$trimmed] = $true
        }
    }
}

$files = Get-ChildItem -Path $InputDir | Where-Object {
    if ($_.Name -match '^page_(\d+)\.(png|jpg|jpeg|bmp)$') {
        $pNum = [int]$matches[1]
        if ($null -eq $allowedNums) { $true } else { $allowedNums.ContainsKey($pNum) }
    } else {
        $false
    }
} | Sort-Object {
    if ($_.BaseName -match 'page_(\d+)') { [int]$matches[1] } else { 0 }
}

$results = New-Object System.Collections.ArrayList

foreach ($file in $files) {
    $pageNum = 0
    if ($file.BaseName -match 'page_(\d+)') {
        $pageNum = [int]$matches[1]
    }
    try {
        $storageFile = Await-Method $asTaskStorageFile ([Windows.Storage.StorageFile]::GetFileFromPathAsync($file.FullName))
        $stream      = Await-Method $asTaskStream      ($storageFile.OpenAsync([Windows.Storage.FileAccessMode]::Read))
        $decoder     = Await-Method $asTaskDecoder     ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream))
        $bitmap      = Await-Method $asTaskBitmap      ($decoder.GetSoftwareBitmapAsync())
        $ocrResult   = Await-Method $asTaskOcr         ($ocrEngine.RecognizeAsync($bitmap))

        # Preserve line breaks from OCR lines for clean academic readability
        $lines = New-Object System.Collections.ArrayList
        foreach ($line in $ocrResult.Lines) {
            if (-not [string]::IsNullOrWhiteSpace($line.Text)) {
                [void]$lines.Add($line.Text.Trim())
            }
        }
        $pageText = ($lines -join "`n")

        if ($stream -is [System.IDisposable]) { $stream.Dispose() }
        if ($bitmap -is [System.IDisposable]) { $bitmap.Dispose() }

        [void]$results.Add(@{
            num = $pageNum
            text = $pageText
        })
    } catch {
        [void]$results.Add(@{
            num = $pageNum
            text = ''
            error = $_.Exception.Message
        })
    }
}

$payload = @{
    success = $true
    pages = @($results)
}

Write-Output (ConvertTo-Json $payload -Depth 5 -Compress)
