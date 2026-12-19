#include <flutter/dart_project.h>
#include <flutter/flutter_view_controller.h>
#include <windows.h>

#include "flutter_window.h"
#include "utils.h"

int APIENTRY wWinMain(_In_ HINSTANCE instance, _In_opt_ HINSTANCE prev,
                      _In_ wchar_t *command_line, _In_ int show_command) {
  // Serialise simultaneous launches until the first window exists.
  HANDLE guard = CreateMutexW(nullptr, FALSE, L"Local\\Skydive.Panel.Start");
  if (!guard) return EXIT_FAILURE;
  const DWORD wait = WaitForSingleObject(guard, 5000);
  if (wait != WAIT_OBJECT_0 && wait != WAIT_ABANDONED) {
    CloseHandle(guard);
    return EXIT_FAILURE;
  }
  HWND existing = FindWindowW(L"SKYDIVE_PANEL_WIN32_WINDOW", L"Skydive");
  if (existing) {
    ShowWindowAsync(existing, SW_RESTORE);
    SetForegroundWindow(existing);
    ReleaseMutex(guard);
    CloseHandle(guard);
    return EXIT_SUCCESS;
  }

  // Attach to console when present (e.g., 'flutter run') or create a
  // new console when running with a debugger.
  if (!::AttachConsole(ATTACH_PARENT_PROCESS) && ::IsDebuggerPresent()) {
    CreateAndAttachConsole();
  }

  // Initialize COM, so that it is available for use in the library and/or
  // plugins.
  ::CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

  flutter::DartProject project(L"data");

  std::vector<std::string> command_line_arguments =
      GetCommandLineArguments();

  project.set_dart_entrypoint_arguments(std::move(command_line_arguments));

  FlutterWindow window(project);
  Win32Window::Point origin(10, 10);
  Win32Window::Size size(400, 318);
  if (!window.Create(L"Skydive", origin, size)) {
    return EXIT_FAILURE;
  }
  ReleaseMutex(guard);
  CloseHandle(guard);
  window.SetQuitOnClose(true);

  ::MSG msg;
  while (::GetMessage(&msg, nullptr, 0, 0)) {
    ::TranslateMessage(&msg);
    ::DispatchMessage(&msg);
  }

  ::CoUninitialize();
  return EXIT_SUCCESS;
}
