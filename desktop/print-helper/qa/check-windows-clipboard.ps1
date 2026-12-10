param(
    [Parameter(Mandatory)][string] $ExpectedImage,
    [Parameter(Mandatory)][string] $Output
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

function Compare-ReceiptImage($Expected, $Actual) {
    if ($null -eq $Actual -or $Actual.Width -ne $Expected.Width -or $Actual.Height -ne $Expected.Height) { return $false }
    for ($y = 0; $y -lt $Expected.Height; $y += 47) {
        for ($x = 0; $x -lt $Expected.Width; $x += 23) {
            if (($Expected.GetPixel($x, $y).ToArgb() -band 0xffffff) -ne ($Actual.GetPixel($x, $y).ToArgb() -band 0xffffff)) { return $false }
        }
    }
    return $true
}

$expected = [System.Drawing.Bitmap]::FromFile($ExpectedImage)
$clipboard = [System.Windows.Forms.Clipboard]::GetImage()
try {
    if (-not (Compare-ReceiptImage $expected $clipboard)) { throw 'A separate Windows process could not read the complete clipboard image.' }
    "WinForms process read a native clipboard image after the Helper exited: $($clipboard.Width) x $($clipboard.Height), matching pixels." |
        Set-Content -LiteralPath (Join-Path $Output 'windows-clipboard-roundtrip.txt')
} finally { if ($clipboard) { $clipboard.Dispose() } }

$paint = Get-Command mspaint.exe -ErrorAction SilentlyContinue
$paintResult = 'Microsoft Paint is unavailable on the Windows runner.'
if ($paint) {
    $process = $null
    try {
        $process = Start-Process -FilePath $paint.Source -PassThru
        $process.WaitForInputIdle(5000) | Out-Null
        $shell = New-Object -ComObject WScript.Shell
        if (-not $shell.AppActivate($process.Id)) { throw 'No active Paint window.' }
        [System.Windows.Forms.SendKeys]::SendWait('^v')
        Start-Sleep -Milliseconds 1200
        [System.Windows.Forms.SendKeys]::SendWait('{F12}')
        Start-Sleep -Milliseconds 1200
        $saved = Join-Path $Output 'paint-pasted-receipt.png'
        [System.Windows.Forms.Clipboard]::SetText($saved)
        [System.Windows.Forms.SendKeys]::SendWait('^a')
        [System.Windows.Forms.SendKeys]::SendWait('^v')
        [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
        for ($attempt = 0; $attempt -lt 20 -and -not (Test-Path -LiteralPath $saved); $attempt++) {
            Start-Sleep -Milliseconds 250
        }
        if (-not (Test-Path -LiteralPath $saved)) { throw 'Paint could not save the pasted image in the runner session.' }
        $pasted = [System.Drawing.Bitmap]::FromFile($saved)
        try {
            if (-not (Compare-ReceiptImage $expected $pasted)) { throw 'Paint output did not match the clipboard image.' }
            $paintResult = 'Microsoft Paint accepted Ctrl+V and saved a matching 50-item image.'
        } finally { $pasted.Dispose() }
    } catch {
        $paintResult = "Microsoft Paint was available, but paste/save could not be verified on the runner. $($_.Exception.Message)"
    } finally {
        if ($process -and -not $process.HasExited) { Stop-Process -Id $process.Id -Force }
    }
}
$expected.Dispose()
$paintResult | Add-Content -LiteralPath (Join-Path $Output 'windows-clipboard-roundtrip.txt')
$paintResult | Write-Output
