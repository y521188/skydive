#include "../windows/runner/panel_pipe.h"
#include <cassert>

int main() {
  std::wstring name(32, L'a');
  auto path = L"\\\\.\\pipe\\skydive-" + name;
  auto connect = [&] {
    HANDLE peer = CreateFileW(path.c_str(), GENERIC_READ | GENERIC_WRITE, 0,
                              nullptr, OPEN_EXISTING, 0, nullptr);
    assert(peer != INVALID_HANDLE_VALUE);
    return peer;
  };
  std::string text;
  PanelPipe pipe;
  SetEnvironmentVariableW(L"SKYDIVE_LINK", (name + name).c_str());
  SetEnvironmentVariableW(L"SKYDIVE_PARENT", L"0");
  assert(!pipe.Start());
  SetEnvironmentVariableW(L"SKYDIVE_PARENT", L"1");
  assert(pipe.Start());
  HANDLE stranger = connect();
  assert(!pipe.Poll(text));
  CloseHandle(stranger);
  PanelPipe local;
  SetEnvironmentVariableW(L"SKYDIVE_LINK", (name + name).c_str());
  SetEnvironmentVariableW(L"SKYDIVE_PARENT", std::to_wstring(GetCurrentProcessId()).c_str());
  assert(local.Start());
  assert(local.Poll(text) && text.empty());
  HANDLE peer = connect();
  assert(local.Poll(text));
  char hello[64]{};
  DWORD n = 0;
  assert(ReadFile(peer, hello, sizeof(hello), &n, nullptr));
  assert(std::string(hello, n) == std::string(32, 'a') + "\n");
  assert(WriteFile(peer, "one", 3, &n, nullptr));
  assert(local.Poll(text) && text.empty());
  assert(WriteFile(peer, "\ntwo\n", 5, &n, nullptr));
  assert(local.Poll(text) && text == "one");
  assert(local.Poll(text) && text == "two");
  assert(!local.Send("bad\nline"));
  std::string backlog;
  for (int i=0; i<1000; i++) backlog += "x\n";
  assert(WriteFile(peer, backlog.data(), static_cast<DWORD>(backlog.size()), &n, nullptr));
  assert(local.Poll(text) && text == "x");
  CloseHandle(peer);
  for (int i=0; i<999; i++) assert(local.Poll(text) && text == "x");
  assert(!local.Poll(text));
}
