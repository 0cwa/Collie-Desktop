# Run in Windows PowerShell 5.1 with -STA on a disposable standard Windows 11 runner.
$ErrorActionPreference = 'Stop'
Write-Output ("Windows: " + [Environment]::OSVersion.Version)
Write-Output ("Interactive: " + [Environment]::UserInteractive)
Write-Output ("Session: " + [Diagnostics.Process]::GetCurrentProcess().SessionId)
Get-Process explorer, ShellExperienceHost -ErrorAction SilentlyContinue |
    Select-Object ProcessName, SessionId
$manager = [Windows.ApplicationModel.DataTransfer.DataTransferManager, Windows.ApplicationModel.DataTransfer, ContentType=WindowsRuntime]
if (!$manager::IsSupported()) { throw 'WinRT sharing is unavailable' }

Add-Type -AssemblyName PresentationFramework
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class ShareSheetProbe {
    [ComImport, Guid("3A3DCD6C-3EAB-43DC-BCDE-45671CE800C8")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface WindowShareInterop {
        IntPtr GetForWindow(IntPtr window, ref Guid iid);
        void ShowShareUIForWindow(IntPtr window);
    }

    [DllImport("combase.dll", CharSet = CharSet.Unicode)]
    private static extern int WindowsCreateString(string value, int length, out IntPtr handle);

    [DllImport("combase.dll")]
    private static extern int WindowsDeleteString(IntPtr handle);

    [DllImport("combase.dll")]
    private static extern int RoGetActivationFactory(
        IntPtr className, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out WindowShareInterop factory);

    public static void Open(IntPtr window) {
        const string className = "Windows.ApplicationModel.DataTransfer.DataTransferManager";
        IntPtr handle;
        Marshal.ThrowExceptionForHR(WindowsCreateString(className, className.Length, out handle));
        try {
            Guid iid = typeof(WindowShareInterop).GUID;
            WindowShareInterop factory;
            Marshal.ThrowExceptionForHR(RoGetActivationFactory(handle, ref iid, out factory));
            factory.ShowShareUIForWindow(window);
        } finally {
            WindowsDeleteString(handle);
        }
    }
}
'@

$script:opened = $false
$script:shareError = $null
$window = [Windows.Window]::new()
$window.Title = 'Synthetic native share availability probe'
$window.Width = 400
$window.Height = 200
$window.Add_ContentRendered({
    try {
        $handle = [Windows.Interop.WindowInteropHelper]::new($window).Handle
        [ShareSheetProbe]::Open($handle)
        $script:opened = $true
    } catch {
        $script:shareError = $_
    } finally {
        $window.Close()
    }
})
$null = $window.ShowDialog()
if ($script:shareError) { throw $script:shareError }
if (!$script:opened) { throw 'WinRT accepted no share window request' }
Write-Output 'WinRT accepted ShowShareUIForWindow. This does not verify a receiver or file handoff.'
