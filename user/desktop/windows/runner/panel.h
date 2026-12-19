#include <shellapi.h>
#include <flutter_windows.h>

namespace {
using Value = flutter::EncodableValue;
constexpr UINT kTray = WM_APP + 21;
constexpr wchar_t kKey[] = L"Software\\Skydive\\Desktop";

void Layout(HWND hwnd, bool expanded, bool center) {
  const HMONITOR monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
  MONITORINFO info{sizeof(info)};
  GetMonitorInfo(monitor, &info);
  const RECT area = info.rcWork;
  RECT old{};
  GetWindowRect(hwnd, &old);
  auto px = [dpi = FlutterDesktopGetDpiForMonitor(monitor)](int n) {
    return MulDiv(n, static_cast<int>(dpi), 96);
  };
  const int width = px(expanded ? 400 : 320), height = px(expanded ? 318 : 54);
  int x = center ? (area.left + area.right - width) / 2
                 : (old.left + old.right - width) / 2;
  int y = center ? (area.top + area.bottom - height) / 2
                 : (old.top + old.bottom - height) / 2;
  x = std::clamp<int>(x, area.left, std::max<int>(area.left, area.right - width));
  y = std::clamp<int>(y, area.top, std::max<int>(area.top, area.bottom - height));
  SetWindowPos(hwnd, HWND_TOPMOST, x, y, width, height, SWP_NOACTIVATE);
  HRGN shape = CreateRoundRectRgn(0, expanded ? 0 : px(8),
      expanded ? width + 1 : px(312) + 1, height + 1, px(expanded ? 56 : 46), px(expanded ? 56 : 46));
  if (!expanded) {
    HRGN close = CreateEllipticRgn(px(296), 0, width + 1, px(24) + 1);
    CombineRgn(shape, shape, close, RGN_OR);
    DeleteObject(close);
  }
  if (!SetWindowRgn(hwnd, shape, TRUE)) DeleteObject(shape);
}

NOTIFYICONDATA Tray(HWND hwnd) {
  NOTIFYICONDATA icon{};
  icon.cbSize = sizeof(icon);
  icon.hWnd = hwnd;
  icon.uID = 1;
  icon.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
  icon.uCallbackMessage = kTray;
  icon.hIcon = LoadIcon(GetModuleHandle(nullptr), MAKEINTRESOURCE(101));
  wcscpy_s(icon.szTip, L"Skydive");
  return icon;
}

void Reveal(HWND hwnd) {
  ShowWindow(hwnd, SW_RESTORE);
  SetForegroundWindow(hwnd);
}

bool Dictate(HWND hwnd) {
  if (GetForegroundWindow() != hwnd || !IsChild(hwnd, GetFocus())) return false;
  for (int key : {VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN, 72}) {
    if (GetAsyncKeyState(key) & 0x8000) return false;
  }
  INPUT keys[4]{};
  for (int i = 0; i < 4; ++i) {
    keys[i].type = INPUT_KEYBOARD;
    keys[i].ki.wVk = (i == 0 || i == 3) ? VK_LWIN : 'H';
    keys[i].ki.dwFlags = i >= 2 ? KEYEVENTF_KEYUP : 0;
  }
  return SendInput(4, keys, sizeof(INPUT)) == 4;
}
}  // namespace
