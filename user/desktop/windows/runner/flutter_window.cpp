#include "flutter_window.h"

#include <optional>
#include <algorithm>
#include "panel.h"

#include "flutter/generated_plugin_registrant.h"

FlutterWindow::FlutterWindow(const flutter::DartProject& project)
    : project_(project) {}

FlutterWindow::~FlutterWindow() {}

bool FlutterWindow::OnCreate() {
  if (!Win32Window::OnCreate()) {
    return false;
  }

  RECT frame = GetClientArea();

  // The size here must match the window dimensions to avoid unnecessary surface
  // creation / destruction in the startup path.
  flutter_controller_ = std::make_unique<flutter::FlutterViewController>(
      frame.right - frame.left, frame.bottom - frame.top, project_);
  // Ensure that basic setup of the controller was successful.
  if (!flutter_controller_->engine() || !flutter_controller_->view()) {
    return false;
  }
  RegisterPlugins(flutter_controller_->engine());
  SetChildContent(flutter_controller_->view()->GetNativeWindow());

  HWND hwnd = GetHandle();
  panel_handle_ = hwnd;
  auto tray = Tray(hwnd);
  Shell_NotifyIcon(NIM_ADD, &tray);
  hotkey_ = RegisterHotKey(hwnd, 1, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_F8);
  channel_ = std::make_unique<flutter::MethodChannel<Value>>(
      flutter_controller_->engine()->messenger(), "skydive/panel",
      &flutter::StandardMethodCodec::GetInstance());
  channel_->SetMethodCallHandler([this, hwnd](const auto& call, auto result) {
    const auto& name = call.method_name();
    bool ok = true;
    if (name == "ready") {
      DWORD done = 0, bytes = sizeof(done);
      expanded_ = RegGetValueW(HKEY_CURRENT_USER, kKey, L"SetupV1",
          RRF_RT_REG_DWORD, nullptr, &done, &bytes) != ERROR_SUCCESS || !done;
      Layout(hwnd, expanded_, true);
      result->Success(Value((expanded_ ? 0 : 1) | (hotkey_ ? 2 : 0) | (pipe_.Start() ? 4 : 0)));
      return;
    } else if (name == "poll") {
      std::string line;
      if (pipe_.Poll(line)) result->Success(Value(line));
      else result->Success();
      return;
    } else if (name == "send") {
      const auto* text = std::get_if<std::string>(call.arguments());
      ok = text && pipe_.Send(*text);
    } else if (name == "disconnect") {
      pipe_.Close();
    } else if (name == "finish") {
      DWORD done = 1;
      ok = RegSetKeyValueW(HKEY_CURRENT_USER, kKey, L"SetupV1", REG_DWORD,
                           &done, sizeof(done)) == ERROR_SUCCESS;
    } else if (name == "bar" || name == "card") {
      expanded_ = name == "card";
      Layout(hwnd, expanded_, false);
    } else if (name == "drag") {
      POINT cursor{};
      if ((GetAsyncKeyState(VK_LBUTTON) & 0x8000) && GetCursorPos(&cursor)) {
        ReleaseCapture();
        PostMessage(hwnd, WM_NCLBUTTONDOWN, HTCAPTION,
                    MAKELPARAM(cursor.x, cursor.y));
      }
    } else if (name == "hide") {
      auto tray_check_ = Tray(hwnd);
      ShowWindow(hwnd, hotkey_ || Shell_NotifyIcon(NIM_MODIFY, &tray_check_)
                           ? SW_HIDE : SW_MINIMIZE);
    } else if (name == "quit") {
      PostMessage(hwnd, WM_CLOSE, 0, 0);
    } else {
      result->NotImplemented();
      return;
    }
    result->Success(Value(ok));
  });
  flutter_controller_->engine()->SetNextFrameCallback([&]() {
    this->Show();
  });

  // Flutter can complete the first frame before the "show window" callback is
  // registered. The following call ensures a frame is pending to ensure the
  // window is shown. It is a no-op if the first frame hasn't completed yet.
  flutter_controller_->ForceRedraw();

  return true;
}

void FlutterWindow::OnDestroy() {
  if (flutter_controller_) {
    auto tray = Tray(panel_handle_);
    Shell_NotifyIcon(NIM_DELETE, &tray);
    if (hotkey_) UnregisterHotKey(panel_handle_, 1);
    pipe_.Close();
    channel_.reset();
    flutter_controller_ = nullptr;
  }

  Win32Window::OnDestroy();
}

LRESULT
FlutterWindow::MessageHandler(HWND hwnd, UINT const message,
                              WPARAM const wparam,
                              LPARAM const lparam) noexcept {
  // Give Flutter, including plugins, an opportunity to handle window messages.
  if (flutter_controller_) {
    std::optional<LRESULT> result =
        flutter_controller_->HandleTopLevelWindowProc(hwnd, message, wparam,
                                                      lparam);
    if (result) {
      return *result;
    }
  }

  switch (message) {
    case WM_DPICHANGED:
      Win32Window::MessageHandler(hwnd, message, wparam, lparam);
      Layout(hwnd, expanded_, false);
      return 0;
    case WM_HOTKEY:
      Reveal(hwnd);
      channel_->InvokeMethod("shortcut", nullptr);
      return 0;
    case kTray:
      if (lparam == WM_LBUTTONUP) Reveal(hwnd);
      if (lparam == WM_RBUTTONUP) {
        Reveal(hwnd);
        channel_->InvokeMethod("options", nullptr);
      }
      return 0;
    case WM_FONTCHANGE:
      flutter_controller_->engine()->ReloadSystemFonts();
      break;
  }

  return Win32Window::MessageHandler(hwnd, message, wparam, lparam);
}
