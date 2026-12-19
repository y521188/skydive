#pragma once
#include <windows.h>
#include <sddl.h>
#include <string>

// One local launcher per window. No blocking calls on the Flutter platform thread.
class PanelPipe {
 public:
  ~PanelPipe() { Close(); }

  bool Start() {
    wchar_t id[65]{}, pid[16]{};
    if (GetEnvironmentVariableW(L"SKYDIVE_LINK", id, 65) != 64 ||
        wcsspn(id, L"0123456789abcdef") != 64 ||
        !GetEnvironmentVariableW(L"SKYDIVE_PARENT", pid, 16)) return false;
    pid[15] = 0;
    parent_ = wcstoul(pid, nullptr, 10);
    if (!parent_) return false;
    SetEnvironmentVariableW(L"SKYDIVE_LINK", nullptr);
    SetEnvironmentVariableW(L"SKYDIVE_PARENT", nullptr);
    std::wstring name = L"\\\\.\\pipe\\skydive-" + std::wstring(id, 32);
    for (int i = 32; i < 64; ++i) hello_ += static_cast<char>(id[i]);
    PSECURITY_DESCRIPTOR sd = nullptr;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(
        L"D:P(A;;GA;;;OW)", SDDL_REVISION_1, &sd, nullptr)) return false;
    SECURITY_ATTRIBUTES sa{sizeof(sa), sd, FALSE};
    handle_ = CreateNamedPipeW(name.c_str(),
        PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
        PIPE_TYPE_BYTE | PIPE_NOWAIT | PIPE_REJECT_REMOTE_CLIENTS,
        1, 65536, 65536, 0, &sa);
    LocalFree(sd);
    return handle_ != INVALID_HANDLE_VALUE;
  }

  bool Send(const std::string& line) {
    if (!connected_ || line.size() > 32768 ||
        line.find('\n') != std::string::npos) return false;
    std::string frame = line + "\n";
    DWORD count = 0;
    if (!WriteFile(handle_, frame.data(), static_cast<DWORD>(frame.size()), &count, nullptr)
        || count != frame.size()) return Close();
    return true;
  }

  bool Poll(std::string& line) {
    if (handle_ == INVALID_HANDLE_VALUE) return false;
    if (!connected_) {
      if (!ConnectNamedPipe(handle_, nullptr)) {
        const DWORD error = GetLastError();
        if (error == ERROR_PIPE_LISTENING) return true;
        if (error != ERROR_PIPE_CONNECTED) return Close();
      }
      ULONG client = 0;
      if (!GetNamedPipeClientProcessId(handle_, &client) || client != parent_)
        return Close();
      connected_ = true;
      if (!Send(hello_)) return false;
      hello_.clear();
    }
    DWORD available = 0;
    if (buffer_.find('\n') == std::string::npos &&
        !PeekNamedPipe(handle_, nullptr, 0, nullptr, &available, nullptr))
      return Close();
    if (available) {
      char bytes[4096];
      DWORD n = 0;
      if (!ReadFile(handle_, bytes, sizeof(bytes), &n, nullptr)) return Close();
      buffer_.append(bytes, n);
    }
    const auto end = buffer_.find('\n');
    if (end == std::string::npos) return buffer_.size() <= 32768 || Close();
    if (end > 32768) return Close();
    line = buffer_.substr(0, end);
    buffer_.erase(0, end + 1);
    return true;
  }

  bool Close() {
    if (handle_ != INVALID_HANDLE_VALUE) CloseHandle(handle_);
    handle_ = INVALID_HANDLE_VALUE;
    connected_ = false;
    return false;
  }

 private:
  HANDLE handle_ = INVALID_HANDLE_VALUE;
  DWORD parent_ = 0;
  bool connected_ = false;
  std::string hello_, buffer_;
};
