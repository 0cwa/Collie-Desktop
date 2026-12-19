// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only

#include "napi.h"

#if defined(_WIN32)
#include <windows.h>
#else
#include <errno.h>
#include <stdio.h>
#if defined(__linux__)
#include <fcntl.h>
#include <linux/fs.h>
#include <sys/syscall.h>
#include <unistd.h>
#endif
#endif

namespace {

void RenameExclusive(const Napi::CallbackInfo& info) {
  const Napi::Env env = info.Env();
  if (info.Length() != 2 || !info[0].IsString() || !info[1].IsString()) {
    Napi::TypeError::New(env, "Expected two directory paths")
        .ThrowAsJavaScriptException();
    return;
  }
#if defined(_WIN32)
  const auto src = info[0].As<Napi::String>().Utf16Value();
  const auto dst = info[1].As<Napi::String>().Utf16Value();
  if (MoveFileExW(reinterpret_cast<LPCWSTR>(src.c_str()),
                  reinterpret_cast<LPCWSTR>(dst.c_str()), 0)) {
    return;
  }
  const DWORD code = GetLastError();
  const bool exists =
      code == ERROR_ALREADY_EXISTS || code == ERROR_FILE_EXISTS ||
      (code == ERROR_ACCESS_DENIED &&
       GetFileAttributesW(reinterpret_cast<LPCWSTR>(dst.c_str())) !=
           INVALID_FILE_ATTRIBUTES);
#else
  const auto src = info[0].As<Napi::String>().Utf8Value();
  const auto dst = info[1].As<Napi::String>().Utf8Value();
#if defined(__APPLE__)
  if (renamex_np(src.c_str(), dst.c_str(), RENAME_EXCL) == 0) {
    return;
  }
#elif defined(__linux__)
  if (syscall(SYS_renameat2, AT_FDCWD, src.c_str(), AT_FDCWD, dst.c_str(),
              RENAME_NOREPLACE) == 0) {
    return;
  }
#else
  errno = ENOTSUP;
#endif
  const int code = errno;
  const bool exists = code == EEXIST || code == ENOTEMPTY;
#endif
  auto error =
      Napi::Error::New(env, "Exclusive backup directory rename failed (" +
                                std::to_string(code) + ")");
  error.Set("code", exists ? "EEXIST" : "ERR_BACKUP_RENAME");
  error.ThrowAsJavaScriptException();
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("renameExclusive", Napi::Function::New(env, RenameExclusive));
  return exports;
}

}  // namespace

NODE_API_MODULE(backup_directory, Init)
