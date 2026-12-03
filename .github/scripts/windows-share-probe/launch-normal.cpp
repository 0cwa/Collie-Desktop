// SPDX-License-Identifier: AGPL-3.0-only
// Lower this disposable Actions runner's own token for the test sender.
#include <windows.h>
#include <sddl.h>
#include <iostream>
#include <string>

bool fail(char const* operation) {
    std::cerr << operation << " failed, Win32 error " << GetLastError() << '\n';
    return false;
}

bool LaunchRestricted(wchar_t const* program, std::wstring& commandLine) {
    HANDLE primary = nullptr;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_DUPLICATE | TOKEN_QUERY |
                          TOKEN_ASSIGN_PRIMARY | TOKEN_ADJUST_DEFAULT, &primary)) {
        return fail("OpenProcessToken");
    }
    HANDLE restricted = nullptr;
    bool created = CreateRestrictedToken(primary, LUA_TOKEN | DISABLE_MAX_PRIVILEGE,
                                         0, nullptr, 0, nullptr, 0, nullptr, &restricted);
    auto restrictionError = GetLastError();
    CloseHandle(primary);
    if (!created) {
        SetLastError(restrictionError);
        return fail("CreateRestrictedToken");
    }
    PSID medium = nullptr;
    if (!ConvertStringSidToSidW(L"S-1-16-8192", &medium)) {
        fail("ConvertStringSidToSidW");
        CloseHandle(restricted);
        return false;
    }
    TOKEN_MANDATORY_LABEL label{};
    label.Label.Sid = medium;
    label.Label.Attributes = SE_GROUP_INTEGRITY;
    if (!SetTokenInformation(restricted, TokenIntegrityLevel, &label,
                             sizeof(label) + GetLengthSid(medium))) {
        fail("SetTokenInformation TokenIntegrityLevel");
        LocalFree(medium);
        CloseHandle(restricted);
        return false;
    }
    LocalFree(medium);

    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    wchar_t desktop[] = L"winsta0\\default";
    startup.lpDesktop = desktop;
    PROCESS_INFORMATION process{};
    if (!CreateProcessAsUserW(restricted, program, commandLine.data(),
                              nullptr, nullptr, FALSE, 0, nullptr, nullptr,
                              &startup, &process)) {
        fail("CreateProcessAsUserW");
        CloseHandle(restricted);
        return false;
    }
    std::cout << "Restricted sender launched as PID " << process.dwProcessId << '\n';
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    CloseHandle(restricted);
    return true;
}

int wmain(int argc, wchar_t** argv) {
    if (argc != 5) return 2;
    std::wstring commandLine;
    for (int i = 1; i < argc; ++i) {
        if (!commandLine.empty()) commandLine += L' ';
        commandLine += L'"';
        commandLine += argv[i];
        commandLine += L'"';
    }
    return LaunchRestricted(argv[1], commandLine) ? 0 : 1;
}
