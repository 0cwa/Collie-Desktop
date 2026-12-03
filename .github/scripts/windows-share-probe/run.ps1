# SPDX-License-Identifier: AGPL-3.0-only
# Run only on a disposable standard Windows 11 ARM runner.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ARCH -ne 'ARM64') {
    throw 'The packaged receiver test requires an isolated ARM64 Actions runner.'
}
$root = Join-Path $env:RUNNER_TEMP 'collie-share-receiver'
$stage = Join-Path $root 'package'
New-Item $stage -ItemType Directory -Force | Out-Null
$receiverName = 'Collie.SyntheticShareReceiver'
$receiverLabel = 'Collie Synthetic Receiver'
$certificate = $null
$certMachine = $null
$activeSender = $null

function Require-Exit([string]$message) {
    if ($LASTEXITCODE -ne 0) { throw "$message (exit $LASTEXITCODE)" }
}

function Await-Value([scriptblock]$probe, [int]$seconds = 20) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    do {
        $value = & $probe
        if ($value) { return $value }
        Start-Sleep -Milliseconds 250
    } while ($clock.Elapsed.TotalSeconds -lt $seconds)
    return $null
}

try {
    $vswhere = Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Microsoft Visual Studio\Installer\vswhere.exe'
    $vs = & $vswhere -latest -products '*' -property installationPath
    if (!$vs) { throw 'Visual Studio not found' }
    Import-Module (Join-Path $vs 'Common7\Tools\Microsoft.VisualStudio.DevShell.dll')
    Enter-VsDevShell -VsInstallPath $vs -SkipAutomaticLocation -DevCmdArguments '-arch=arm64 -host_arch=arm64'

    $sdk = $env:WindowsSDKVersion.TrimEnd('\')
    $include = Join-Path $env:WindowsSdkDir "Include\$sdk\cppwinrt"
    if (!(Test-Path (Join-Path $include 'winrt\base.h'))) { throw 'SDK C++/WinRT headers missing' }
    Push-Location $root
    try {
        & cl.exe /nologo /std:c++20 /EHsc /MT "/I$include" (Join-Path $PSScriptRoot 'sender.cpp') "/Fe:$root\sender.exe" /link /SUBSYSTEM:WINDOWS /ENTRY:wmainCRTStartup windowsapp.lib user32.lib advapi32.lib
        Require-Exit 'Sender build failed'
        & cl.exe /nologo /std:c++20 /EHsc /MT (Join-Path $PSScriptRoot 'launch-normal.cpp') "/Fe:$root\launch-normal.exe" /link advapi32.lib
        Require-Exit 'Restricted launch helper build failed'
        & cl.exe /nologo /std:c++20 /EHsc /MT "/I$include" (Join-Path $PSScriptRoot 'receiver.cpp') "/Fe:$stage\receiver.exe" /link windowsapp.lib
        Require-Exit 'Receiver build failed'
    } finally { Pop-Location }

    Copy-Item (Join-Path $PSScriptRoot 'AppxManifest.xml') $stage
    Add-Type -AssemblyName System.Drawing
    foreach ($asset in @(@('Logo.png', 150), @('SmallLogo.png', 44))) {
        $size = [int]$asset[1]
        $bitmap = [Drawing.Bitmap]::new($size, $size)
        try {
            $graphics = [Drawing.Graphics]::FromImage($bitmap)
            try { $graphics.Clear([Drawing.Color]::Navy) } finally { $graphics.Dispose() }
            $bitmap.Save((Join-Path $stage $asset[0]), [Drawing.Imaging.ImageFormat]::Png)
        } finally { $bitmap.Dispose() }
    }

    $bin = Join-Path $env:WindowsSdkDir "bin\$sdk"
    $makeAppx = @('arm64', 'x64') | ForEach-Object { Join-Path $bin "$_\makeappx.exe" } |
        Where-Object { Test-Path $_ } | Select-Object -First 1
    $signTool = @('arm64', 'x64') | ForEach-Object { Join-Path $bin "$_\signtool.exe" } |
        Where-Object { Test-Path $_ } | Select-Object -First 1
    if (!$makeAppx -or !$signTool) { throw 'MSIX tools unavailable' }
    $msix = Join-Path $root 'CollieShareTest.msix'
    & $makeAppx pack /d $stage /p $msix /o
    Require-Exit 'MSIX packaging failed'
    $certificate = New-SelfSignedCertificate -Subject 'CN=Collie Synthetic Share Probe' -Type CodeSigningCert -CertStoreLocation 'Cert:\CurrentUser\My' -KeyAlgorithm RSA -KeyLength 2048 -NotAfter ([DateTime]::Now.AddHours(3))
    $publicCertificate = Join-Path $root 'test-signer.cer'
    Export-Certificate -Cert $certificate -FilePath $publicCertificate | Out-Null
    $certMachine = Import-Certificate -FilePath $publicCertificate -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople'
    & $signTool sign /sha1 $certificate.Thumbprint /s My /fd SHA256 $msix
    Require-Exit 'MSIX signature failed'
    Add-AppxPackage -Path $msix
    $receiver = Get-AppxPackage -Name $receiverName
    if (!$receiver) { throw 'Synthetic Share Target was not registered' }
    Write-Host "Registered share receiver: $($receiver.PackageFamilyName)"
    whoami /groups | Select-String 'Mandatory Label'
    Get-Process explorer, ShellExperienceHost -ErrorAction SilentlyContinue |
        ForEach-Object { Write-Host "Shell process $($_.Name), session $($_.SessionId)" }
    $receipt = Join-Path $env:LOCALAPPDATA "Packages\$($receiver.PackageFamilyName)\LocalState\receipt.txt"

    $png = Join-Path $root 'first.png'
    $wave = Join-Path $root 'second.wav'
    Copy-Item (Join-Path $stage 'SmallLogo.png') $png
    [IO.File]::WriteAllBytes($wave, [Convert]::FromBase64String('UklGRigAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQQAAACAgICA'))

    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
    $condition = [Windows.Automation.PropertyCondition]::new(
        [Windows.Automation.AutomationElement]::NameProperty, $receiverLabel)
    $findTile = {
        $top = [Windows.Automation.AutomationElement]::RootElement
        $candidate = $top.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
        while ($candidate) {
            $pattern = $null
            if ($candidate.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
                return $pattern
            }
            $candidate = [Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($candidate)
        }
    }

    function Start-NormalSender([string]$logPath) {
        $launchMessage = & (Join-Path $root 'launch-normal.exe') (Join-Path $root 'sender.exe') $logPath $png $wave
        Require-Exit 'Could not start the restricted sender'
        Write-Host $launchMessage
        $pidLine = Await-Value {
            if (Test-Path $logPath) {
                Select-String -Path $logPath -Pattern '^sender pid ([0-9]+)$' | Select-Object -First 1
            }
        }
        if (!$pidLine) { throw 'Sender did not report its PID' }
        $sender = Get-Process -Id ([int]$pidLine.Matches[0].Groups[1].Value)
        if (!(Await-Value { Select-String -Path $logPath -Quiet -SimpleMatch 'sender token not elevated' })) {
            Get-Content $logPath
            Stop-Process -InputObject $sender -ErrorAction SilentlyContinue
            throw 'The restricted sender still reported elevation'
        }
        return $sender
    }

    $shareButtonCondition = [Windows.Automation.PropertyCondition]::new(
        [Windows.Automation.AutomationElement]::NameProperty, 'Share synthetic files')
    function Open-SharePicker([Diagnostics.Process]$sender) {
        $element = Await-Value {
            $sender.Refresh()
            if (!$sender.MainWindowHandle) { return }
            $owner = [Windows.Automation.AutomationElement]::FromHandle($sender.MainWindowHandle)
            $button = $owner.FindFirst([Windows.Automation.TreeScope]::Descendants, $shareButtonCondition)
            if ($button -and $button.Current.IsEnabled) { return $button }
        }
        if (!$element) { throw 'Sender Share button was not reachable' }
        $element.SetFocus()
        $element.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    }

    $cancelLog = Join-Path $root 'cancel.log'
    $activeSender = Start-NormalSender $cancelLog
    Open-SharePicker $activeSender
    if (!(Await-Value $findTile)) {
        if (Test-Path $cancelLog) { Get-Content $cancelLog }
        $top = [Windows.Automation.AutomationElement]::RootElement
        $windows = $top.FindAll([Windows.Automation.TreeScope]::Children, [Windows.Automation.Condition]::TrueCondition)
        foreach ($child in $windows) {
            Write-Host ("Desktop window: name={0}, class={1}, id={2}" -f
                $child.Current.Name, $child.Current.ClassName, $child.Current.AutomationId)
        }
        throw 'Registered test receiver was not visible in the native chooser'
    }
    [Windows.Forms.SendKeys]::SendWait('{ESC}')
    if (Await-Value { Test-Path $receipt } 2) { throw 'Canceled chooser invoked the receiver' }
    Get-Content $cancelLog
    if (Select-String -Quiet -SimpleMatch 'stream requested' $cancelLog) {
        throw 'Cancel opened a synthetic file stream'
    }
    if (Await-Value $findTile 1) { throw 'Escape did not dismiss the native chooser' }
    Stop-Process -InputObject $activeSender -ErrorAction SilentlyContinue
    $activeSender = $null
    Write-Host 'Native chooser cancellation dismissed the target without opening either stream.'

    $deliveryLog = Join-Path $root 'delivery.log'
    $activeSender = Start-NormalSender $deliveryLog
    Open-SharePicker $activeSender
    $tile = Await-Value $findTile
    if (!$tile) { throw 'Could not select the synthetic receiver' }
    $tile.Invoke()
    if (!(Await-Value { (Test-Path $receipt) -and (Select-String -Quiet -SimpleMatch 'completed' $receipt) })) {
        if (Test-Path $receipt) { Get-Content $receipt }
        if (Test-Path $deliveryLog) { Get-Content $deliveryLog }
        throw 'Native receiving app did not complete the file read'
    }
    $rows = @(Get-Content $receipt)
    if ($rows.Count -ne 3) { throw 'Unexpected receipt row count' }
    $fixtures = @($png, $wave)
    for ($i = 0; $i -lt $fixtures.Count; $i++) {
        $fields = $rows[$i].Split([char]9)
        $item = Get-Item $fixtures[$i]
        $digest = (Get-FileHash $item.FullName -Algorithm SHA256).Hash
        if ($fields.Length -ne 4 -or $fields[0] -cne $item.Name -or
            $fields[2] -ne "$($item.Length)" -or $fields[3] -ne $digest) {
            throw "Receiver hash, length or order did not match $($item.Name)"
        }
        if (($i -eq 0 -and $fields[1] -ne 'image/png') -or
            ($i -eq 1 -and $fields[1] -notmatch '^audio/(wav|wave|x-wav)$')) {
            throw "Unexpected received MIME type $($fields[1]) for $($item.Name)"
        }
    }
    Get-Content $receipt
    Get-Content $deliveryLog
    Write-Host 'Native receiving app verified both synthetic files, MIME classes, byte hashes and order.'
} finally {
    if ($activeSender) { Stop-Process -InputObject $activeSender -ErrorAction SilentlyContinue }
    $installed = Get-AppxPackage -Name $receiverName
    if ($installed) { Remove-AppxPackage -Package $installed.PackageFullName -ErrorAction SilentlyContinue }
    if ($certMachine) { Remove-Item -LiteralPath "Cert:\LocalMachine\TrustedPeople\$($certMachine.Thumbprint)" -ErrorAction SilentlyContinue }
    if ($certificate) { Remove-Item -LiteralPath "Cert:\CurrentUser\My\$($certificate.Thumbprint)" -ErrorAction SilentlyContinue }
    Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}
