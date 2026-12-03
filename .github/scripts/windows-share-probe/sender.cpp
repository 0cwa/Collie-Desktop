// SPDX-License-Identifier: AGPL-3.0-only
// Disposable native share sender for the offline receiving-app probe.
#include <windows.h>
#include <shobjidl_core.h>
#include <winrt/Windows.ApplicationModel.DataTransfer.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Storage.h>
#include <winrt/Windows.Storage.Streams.h>

#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <string>
#include <vector>

using namespace winrt;
using namespace Windows::ApplicationModel::DataTransfer;
using namespace Windows::Foundation;
using namespace Windows::Storage;
using namespace Windows::Storage::Streams;

constexpr int shareButtonId = 100;
DataTransferManager manager{nullptr};
std::filesystem::path senderLog;

void log(std::string const& message) {
    std::ofstream output(senderLog, std::ios::app);
    output << message << '\n';
}

fire_and_forget serveFile(StreamedFileDataRequest request,
                         std::vector<uint8_t> bytes, std::string name) {
    try {
        log("stream requested " + name);
        DataWriter writer(request);
        writer.WriteBytes(bytes);
        co_await writer.StoreAsync();
        writer.DetachStream();
        request.Close();
        log("stream finished " + name);
    } catch (hresult_error const& error) {
        log("stream failed " + to_string(error.message()));
        request.FailAndClose(StreamedFileFailureMode::Incomplete);
    }
}

IAsyncOperation<StorageFile> streamFile(std::filesystem::path path) {
    std::ifstream input(path, std::ios::binary);
    if (!input) {
        throw hresult_error(E_FAIL, L"Synthetic input file missing");
    }
    std::vector<uint8_t> bytes(
        (std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
    auto name = path.filename().wstring();
    StorageFile streamed = co_await StorageFile::CreateStreamedFileAsync(
        name, [bytes = std::move(bytes), name](StreamedFileDataRequest const& request) {
            serveFile(request, bytes, to_string(name));
        }, nullptr);
    co_return streamed;
}

fire_and_forget openShare(HWND window, std::filesystem::path first,
                          std::filesystem::path second) {
    try {
        StorageFile photo = co_await streamFile(first);
        StorageFile audio = co_await streamFile(second);
        auto interop = get_activation_factory<DataTransferManager, IDataTransferManagerInterop>();
        check_hresult(interop->GetForWindow(
            window, guid_of<IDataTransferManager>(), put_abi(manager)));
        manager.DataRequested([photo, audio](auto const&, DataRequestedEventArgs const& args) {
            log("data callback entered");
            auto package = args.Request().Data();
            package.Properties().Title(L"Synthetic Collie share");
            std::vector<IStorageItem> items{photo, audio};
            package.SetStorageItems(items, true);
            package.ShareCompleted([](auto const&, auto const&) { log("share completed"); });
            package.ShareCanceled([](auto const&, auto const&) { log("share canceled"); });
            log("data requested");
        });
        log("registered data callback on thread " + std::to_string(GetCurrentThreadId()));
        auto button = GetDlgItem(window, shareButtonId);
        EnableWindow(button, TRUE);
        PostMessageW(window, WM_COMMAND, MAKEWPARAM(shareButtonId, BN_CLICKED),
                     reinterpret_cast<LPARAM>(button));
    } catch (hresult_error const& error) {
        log("sender failed " + to_string(error.message()));
        PostMessageW(window, WM_CLOSE, 0, 0);
    }
}

LRESULT CALLBACK WindowProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam) {
    switch (message) {
    case WM_COMMAND:
        if (LOWORD(wParam) != shareButtonId || HIWORD(wParam) != BN_CLICKED) {
            break;
        }
        try {
            SetForegroundWindow(hwnd);
            log("sender session UI thread " + std::to_string(GetCurrentThreadId()) +
                (GetForegroundWindow() == hwnd ? " foreground" : " background"));
            auto interop = get_activation_factory<DataTransferManager, IDataTransferManagerInterop>();
            check_hresult(interop->ShowShareUIForWindow(hwnd));
            log("chooser requested from message loop");
        } catch (hresult_error const& error) {
            log("chooser failed " + to_string(error.message()));
            PostMessageW(hwnd, WM_CLOSE, 0, 0);
        }
        return 0;
    case WM_TIMER:
        DestroyWindow(hwnd);
        return 0;
    case WM_DESTROY:
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(hwnd, message, wParam, lParam);
}

int wmain(int argc, wchar_t** argv) {
    if (argc != 4) {
        return 2;
    }
    senderLog = argv[1];
    log("sender pid " + std::to_string(GetCurrentProcessId()));
    HANDLE token = nullptr;
    if (OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) {
        TOKEN_ELEVATION level{};
        DWORD length = 0;
        if (GetTokenInformation(token, TokenElevation, &level, sizeof(level), &length)) {
            log(level.TokenIsElevated ? "sender token elevated" : "sender token not elevated");
        }
        CloseHandle(token);
    }
    init_apartment(apartment_type::single_threaded);
    WNDCLASSW cls{};
    cls.hInstance = GetModuleHandleW(nullptr);
    cls.lpfnWndProc = WindowProc;
    cls.lpszClassName = L"CollieSyntheticShareSender";
    if (!RegisterClassW(&cls)) {
        return 3;
    }
    HWND hwnd = CreateWindowExW(0, cls.lpszClassName, L"Collie Synthetic Share Sender",
                               WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT, 550, 350,
                               nullptr, nullptr, cls.hInstance, nullptr);
    if (!hwnd) {
        return 4;
    }
    HWND button = CreateWindowExW(0, L"BUTTON", L"Share synthetic files",
        WS_CHILD | WS_VISIBLE | WS_DISABLED | BS_PUSHBUTTON, 20, 20, 220, 48, hwnd,
        reinterpret_cast<HMENU>(shareButtonId), cls.hInstance, nullptr);
    if (!button) return 5;
    ShowWindow(hwnd, SW_SHOWNORMAL);
    UpdateWindow(hwnd);
    SetTimer(hwnd, 1, 35000, nullptr);
    log("owner HWND created on thread " + std::to_string(GetCurrentThreadId()));
    openShare(hwnd, argv[2], argv[3]);

    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    manager = nullptr;
    return 0;
}
