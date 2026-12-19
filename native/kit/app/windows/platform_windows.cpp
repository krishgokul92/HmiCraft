// The four places for Windows (platform.h): a window with an OpenGL ES 3.0 context from the
// desktop graphics driver (WGL), pointer and key messages, a swap with vsync, and the console.
// A finished example of what a port writes.
#include <windows.h>
#include <windowsx.h>

#include <algorithm>
#include <cstdio>
#include <string>

#include "platform.h"

namespace {

using CreateContextAttribs = HGLRC(WINAPI*)(HDC, HGLRC, const int*);
using SwapInterval = BOOL(WINAPI*)(int);
constexpr int kMajorVersion = 0x2091;   // WGL_CONTEXT_MAJOR_VERSION_ARB
constexpr int kMinorVersion = 0x2092;   // WGL_CONTEXT_MINOR_VERSION_ARB
constexpr int kProfileMask = 0x9126;    // WGL_CONTEXT_PROFILE_MASK_ARB
constexpr int kEsProfile = 0x0004;      // WGL_CONTEXT_ES2_PROFILE_BIT_EXT, also for ES 3

std::string utf8(const wchar_t* text, int length) {
  if (length <= 0) return {};
  const int size = WideCharToMultiByte(CP_UTF8, 0, text, length, nullptr, 0, nullptr, nullptr);
  std::string out(static_cast<size_t>(size), '\0');
  WideCharToMultiByte(CP_UTF8, 0, text, length, out.data(), size, nullptr, nullptr);
  return out;
}

std::wstring wide(const char* text) {
  if (text == nullptr || *text == '\0') return {};
  const int n = MultiByteToWideChar(CP_UTF8, 0, text, -1, nullptr, 0);
  std::wstring out(static_cast<size_t>(n), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, text, -1, out.data(), n);
  out.resize(static_cast<size_t>(n > 0 ? n - 1 : 0));
  return out;
}

int heldKeys() {
  int keys = 0;
  if (GetKeyState(VK_SHIFT) < 0) keys |= ARTZ_SHIFT;
  if (GetKeyState(VK_CONTROL) < 0) keys |= ARTZ_CTRL;
  if (GetKeyState(VK_MENU) < 0) keys |= ARTZ_ALT;
  if (GetKeyState(VK_LWIN) < 0 || GetKeyState(VK_RWIN) < 0) keys |= ARTZ_META;
  return keys;
}

/** The name web browsers give a key, which the engine expects. */
std::string keyName(WPARAM vk, LPARAM l) {
  switch (vk) {
    case VK_RETURN: return "Enter";
    case VK_ESCAPE: return "Escape";
    case VK_TAB: return "Tab";
    case VK_BACK: return "Backspace";
    case VK_DELETE: return "Delete";
    case VK_LEFT: return "ArrowLeft";
    case VK_RIGHT: return "ArrowRight";
    case VK_UP: return "ArrowUp";
    case VK_DOWN: return "ArrowDown";
    case VK_HOME: return "Home";
    case VK_END: return "End";
    case VK_PRIOR: return "PageUp";
    case VK_NEXT: return "PageDown";
    case VK_SHIFT: return "Shift";
    case VK_CONTROL: return "Control";
    case VK_MENU: return "Alt";
    case VK_SPACE: return " ";
    default: break;
  }
  if (vk >= VK_F1 && vk <= VK_F24) return "F" + std::to_string(vk - VK_F1 + 1);
  BYTE state[256];
  if (GetKeyboardState(state) == FALSE) return "Unidentified";
  wchar_t buffer[8];
  const int n = ToUnicode(static_cast<UINT>(vk), static_cast<UINT>((l >> 16) & 0xff), state,
                          buffer, 8, 4);
  if (n <= 0 || buffer[0] < 0x20) return "Unidentified";
  return utf8(buffer, n);
}

void copy(char* problem, size_t size, const char* text) {
  if (size > 0) std::snprintf(problem, size, "%s", text);
}

}  // namespace

struct app_platform {
  HWND window = nullptr;
  HDC dc = nullptr;
  HGLRC context = nullptr;
  bool closed = false;
  artz_engine* engine = nullptr;

  double density() const {
    const UINT dpi = GetDpiForWindow(window);
    return dpi > 0 ? dpi / 96.0 : 1.0;
  }

  void size(int& w, int& h) const {
    RECT r;
    GetClientRect(window, &r);
    w = r.right - r.left;
    h = r.bottom - r.top;
  }

  void pointer(int phase, WPARAM w, LPARAM l) {
    if (engine == nullptr) return;
    const UINT32 id = GET_POINTERID_WPARAM(w);
    POINTER_INPUT_TYPE type = PT_POINTER;
    GetPointerType(id, &type);
    const int kind = type == PT_TOUCH ? ARTZ_TOUCH : type == PT_PEN ? ARTZ_PEN : ARTZ_MOUSE;
    POINT p{GET_X_LPARAM(l), GET_Y_LPARAM(l)};
    ScreenToClient(window, &p);
    if (kind == ARTZ_MOUSE && phase == ARTZ_DOWN) SetCapture(window);
    if (kind == ARTZ_MOUSE && phase == ARTZ_UP) ReleaseCapture();
    artz_pointer(engine, phase, static_cast<int>(id), p.x, p.y, kind, 0, heldKeys());
  }

  static LRESULT CALLBACK handle(HWND window, UINT message, WPARAM w, LPARAM l) {
    auto* self = reinterpret_cast<app_platform*>(GetWindowLongPtrW(window, GWLP_USERDATA));
    if (self == nullptr) return DefWindowProcW(window, message, w, l);
    switch (message) {
      case WM_CLOSE:
        self->closed = true;
        return 0;
      case WM_ERASEBKGND:
        return 1;
      case WM_SIZE:
        if (self->engine != nullptr) {
          int width = 0, height = 0;
          self->size(width, height);
          artz_resize(self->engine, width, height, self->density());
        }
        return 0;
      case WM_POINTERDOWN: self->pointer(ARTZ_DOWN, w, l); return 0;
      case WM_POINTERUPDATE: self->pointer(ARTZ_MOVE, w, l); return 0;
      case WM_POINTERUP: self->pointer(ARTZ_UP, w, l); return 0;
      case WM_POINTERCAPTURECHANGED: self->pointer(ARTZ_CANCEL, w, l); return 0;
      case WM_POINTERLEAVE: self->pointer(ARTZ_LEAVE, w, l); return 0;
      case WM_MOUSEWHEEL:
        if (self->engine != nullptr) {
          POINT p{GET_X_LPARAM(l), GET_Y_LPARAM(l)};
          ScreenToClient(window, &p);
          const double notches = GET_WHEEL_DELTA_WPARAM(w) / static_cast<double>(WHEEL_DELTA);
          artz_wheel(self->engine, p.x, p.y, 0, -notches * 100 * self->density());
        }
        return 0;
      case WM_KEYDOWN:
      case WM_SYSKEYDOWN:
      case WM_KEYUP:
      case WM_SYSKEYUP: {
        const bool down = message == WM_KEYDOWN || message == WM_SYSKEYDOWN;
        if (w == VK_F4 && GetKeyState(VK_MENU) < 0) break;
        if (self->engine != nullptr) {
          artz_key(self->engine, down ? 1 : 0, keyName(w, l).c_str(), heldKeys(),
                 down && (l & (1 << 30)) != 0 ? 1 : 0);
        }
        return 0;
      }
      case WM_CHAR:
      case WM_SYSCHAR:
        return 0;
      default:
        break;
    }
    return DefWindowProcW(window, message, w, l);
  }
};

// 1. The display and an OpenGL ES 3.0 context ----------------------------------------------

app_platform* platform_open(const app_display_wish* wish, char* problem, size_t problem_size) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  EnableMouseInPointer(TRUE);
  const HINSTANCE instance = GetModuleHandleW(nullptr);
  static const wchar_t* const name = L"HmiApp";
  WNDCLASSW c{};
  c.style = CS_OWNDC;
  c.lpfnWndProc = app_platform::handle;
  c.hInstance = instance;
  c.hCursor = LoadCursorW(nullptr, reinterpret_cast<LPCWSTR>(IDC_ARROW));
  c.lpszClassName = name;
  RegisterClassW(&c);

  // The size wished, else 1280 x 720, made smaller to fit the screen; or the whole screen.
  RECT area{};
  SystemParametersInfoW(SPI_GETWORKAREA, 0, &area, 0);
  const int areaWidth = area.right - area.left, areaHeight = area.bottom - area.top;
  int width = wish->width > 0 ? wish->width : 1280;
  int height = wish->height > 0 ? wish->height : 720;
  const double scale =
      std::min({1.0, 0.92 * areaWidth / width, 0.92 * areaHeight / static_cast<double>(height)});
  width = std::max(1, static_cast<int>(width * scale));
  height = std::max(1, static_cast<int>(height * scale));
  DWORD style = WS_OVERLAPPEDWINDOW;
  int x = area.left, y = area.top, w = width, h = height;
  if (wish->fullscreen != 0) {
    style = WS_POPUP;
    x = 0;
    y = 0;
    w = GetSystemMetrics(SM_CXSCREEN);
    h = GetSystemMetrics(SM_CYSCREEN);
  } else {
    RECT r{0, 0, width, height};
    AdjustWindowRect(&r, style, FALSE);
    w = r.right - r.left;
    h = r.bottom - r.top;
    x = area.left + (areaWidth - w) / 2;
    y = area.top + (areaHeight - h) / 2;
  }
  auto* p = new app_platform();
  p->window = CreateWindowW(name, wide(wish->title).c_str(), style, x, y, w, h, nullptr, nullptr,
                            instance, nullptr);
  if (p->window == nullptr) {
    copy(problem, problem_size, "cannot open a window");
    delete p;
    return nullptr;
  }
  SetWindowLongPtrW(p->window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(p));
  p->dc = GetDC(p->window);
  PIXELFORMATDESCRIPTOR pixel{};
  pixel.nSize = sizeof pixel;
  pixel.nVersion = 1;
  pixel.dwFlags = PFD_DRAW_TO_WINDOW | PFD_SUPPORT_OPENGL | PFD_DOUBLEBUFFER;
  pixel.iPixelType = PFD_TYPE_RGBA;
  pixel.cColorBits = 24;
  if (SetPixelFormat(p->dc, ChoosePixelFormat(p->dc, &pixel), &pixel) == FALSE) {
    copy(problem, problem_size, "no pixel format for OpenGL");
    platform_close(p);
    return nullptr;
  }
  // The OpenGL ES context is asked for through an old desktop one.
  const HGLRC old = wglCreateContext(p->dc);
  wglMakeCurrent(p->dc, old);
  const auto create = reinterpret_cast<CreateContextAttribs>(
      reinterpret_cast<void*>(wglGetProcAddress("wglCreateContextAttribsARB")));
  if (create != nullptr) {
    const int wanted[] = {kMajorVersion, 3, kMinorVersion, 0, kProfileMask, kEsProfile, 0};
    p->context = create(p->dc, nullptr, wanted);
  }
  wglMakeCurrent(nullptr, nullptr);
  wglDeleteContext(old);
  if (p->context == nullptr || wglMakeCurrent(p->dc, p->context) == FALSE) {
    copy(problem, problem_size, "the graphics driver has no OpenGL ES 3.0");
    platform_close(p);
    return nullptr;
  }
  if (const auto interval = reinterpret_cast<SwapInterval>(
          reinterpret_cast<void*>(wglGetProcAddress("wglSwapIntervalEXT")))) {
    interval(1);
  }
  if (wish->visible != 0) {
    ShowWindow(p->window, SW_SHOW);
    SetForegroundWindow(p->window);
  }
  return p;
}

void* platform_gl_function(const char* name) {
  void* f = reinterpret_cast<void*>(wglGetProcAddress(name));
  const auto bad = [](void* q) {
    return q == nullptr || q == reinterpret_cast<void*>(1) || q == reinterpret_cast<void*>(2) ||
           q == reinterpret_cast<void*>(3) || q == reinterpret_cast<void*>(-1);
  };
  if (!bad(f)) return f;
  // OpenGL 1.1 functions come from the system's library.
  static const HMODULE system = LoadLibraryW(L"opengl32.dll");
  return reinterpret_cast<void*>(GetProcAddress(system, name));
}

void platform_size(app_platform* platform, int* width, int* height, double* density) {
  platform->size(*width, *height);
  *density = platform->density();
}

void platform_close(app_platform* platform) {
  if (platform == nullptr) return;
  // The engine is gone by now; messages while the window closes must not reach it.
  platform->engine = nullptr;
  if (platform->context != nullptr) {
    wglMakeCurrent(nullptr, nullptr);
    wglDeleteContext(platform->context);
  }
  if (platform->dc != nullptr) ReleaseDC(platform->window, platform->dc);
  if (platform->window != nullptr) DestroyWindow(platform->window);
  delete platform;
}

// 2. Touch, keys and size changes -----------------------------------------------------------

int platform_events(app_platform* platform, artz_engine* engine) {
  platform->engine = engine;
  MSG m;
  while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE) != FALSE) {
    TranslateMessage(&m);
    DispatchMessageW(&m);
  }
  return platform->closed ? 0 : 1;
}

// 3. Showing a frame -------------------------------------------------------------------------

void platform_show(app_platform* platform) { SwapBuffers(platform->dc); }

// 4. The log ---------------------------------------------------------------------------------

void platform_log(int level, const char* message) {
  std::FILE* to = level == ARTZ_INFO ? stdout : stderr;
  std::fprintf(to, "%s%s\n", level == ARTZ_ERROR ? "error: " : level == ARTZ_WARNING ? "warning: " : "",
               message);
  std::fflush(to);
}
