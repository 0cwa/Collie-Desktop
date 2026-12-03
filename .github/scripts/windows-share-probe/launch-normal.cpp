// SPDX-License-Identifier: AGPL-3.0-only
// Start a disposable test sender in the interactive Explorer user's context.
#include <windows.h>
#include <servprov.h>
#include <exdisp.h>
#include <shldisp.h>
#include <shlobj.h>
#include <wrl/client.h>
#include <iostream>
#include <string>

using Microsoft::WRL::ComPtr;

HRESULT LaunchFromExplorer(wchar_t const* program, std::wstring const& arguments) {
    ComPtr<IShellWindows> windows;
    HRESULT result = CoCreateInstance(CLSID_ShellWindows, nullptr, CLSCTX_LOCAL_SERVER,
                                      IID_PPV_ARGS(&windows));
    if (FAILED(result)) return result;

    VARIANT location{};
    VARIANT root{};
    long desktopHwnd = 0;
    ComPtr<IDispatch> desktop;
    result = windows->FindWindowSW(&location, &root, SWC_DESKTOP, &desktopHwnd,
                                   SWFO_NEEDDISPATCH, &desktop);
    if (FAILED(result)) return result;
    if (!desktop) return E_FAIL;

    ComPtr<IServiceProvider> provider;
    result = desktop.As(&provider);
    if (FAILED(result)) return result;
    ComPtr<IShellBrowser> browser;
    result = provider->QueryService(SID_STopLevelBrowser, IID_PPV_ARGS(&browser));
    if (FAILED(result)) return result;
    ComPtr<IShellView> view;
    result = browser->QueryActiveShellView(&view);
    if (FAILED(result)) return result;

    ComPtr<IDispatch> dispatch;
    result = view->GetItemObject(SVGIO_BACKGROUND, IID_PPV_ARGS(&dispatch));
    if (FAILED(result)) return result;
    ComPtr<IShellFolderViewDual> folder;
    result = dispatch.As(&folder);
    if (FAILED(result)) return result;
    ComPtr<IDispatch> application;
    result = folder->get_Application(&application);
    if (FAILED(result)) return result;
    ComPtr<IShellDispatch2> shell;
    result = application.As(&shell);
    if (FAILED(result)) return result;

    BSTR filename = SysAllocString(program);
    VARIANT args{};
    args.vt = VT_BSTR;
    args.bstrVal = SysAllocString(arguments.c_str());
    VARIANT empty{};
    VARIANT visibility{};
    visibility.vt = VT_I4;
    visibility.lVal = SW_SHOWNORMAL;
    result = shell->ShellExecute(filename, args, empty, empty, visibility);
    VariantClear(&args);
    SysFreeString(filename);
    return result;
}

int wmain(int argc, wchar_t** argv) {
    if (argc != 5) return 2;
    HRESULT result = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    if (FAILED(result)) return 3;
    std::wstring arguments;
    for (int i = 2; i < argc; ++i) {
        if (!arguments.empty()) arguments += L' ';
        arguments += L'"';
        arguments += argv[i];
        arguments += L'"';
    }
    result = LaunchFromExplorer(argv[1], arguments);
    CoUninitialize();
    if (FAILED(result)) {
        std::cerr << "Explorer launch HRESULT 0x" << std::hex << result << '\n';
        return 1;
    }
    return 0;
}
