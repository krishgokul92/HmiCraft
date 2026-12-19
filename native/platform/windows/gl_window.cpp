#include "gl_window.h"

#include <windows.h>
#include <windowsx.h>

namespace artz::platform {

namespace {

// WGL extensions: an OpenGL ES context from the normal desktop driver.
using CreateContextAttribs = HGLRC(WINAPI*)(HDC, HGLRC, const int*);
using SwapInterval = BOOL(WINAPI*)(int);
constexpr int kMajorVersion = 0x2091;
constexpr int kMinorVersion = 0x2092;
constexpr int kProfileMask = 0x9126;
constexpr int kEsProfile = 0x0004;
constexpr UINT_PTR kPaintTimer = 1;

void* address(const char* name) {
  void* p = reinterpret_cast<void*>(wglGetProcAddress(name));
  if (p != nullptr && p != reinterpret_cast<void*>(1) && p != reinterpret_cast<void*>(2) &&
      p != reinterpret_cast<void*>(3) && p != reinterpret_cast<void*>(-1)) {
    return p;
  }
  // OpenGL 1.1 functions come from the system library.
  static const HMODULE system = LoadLibraryW(L"opengl32.dll");
  return reinterpret_cast<void*>(GetProcAddress(system, name));
}

std::string utf8(const wchar_t* text, int length) {
  if (length <= 0) return {};
  const int size = WideCharToMultiByte(CP_UTF8, 0, text, length, nullptr, 0, nullptr, nullptr);
  std::string out(static_cast<size_t>(size), '\0');
  WideCharToMultiByte(CP_UTF8, 0, text, length, out.data(), size, nullptr, nullptr);
  return out;
}

int heldKeys() {
  int keys = 0;
  if (GetKeyState(VK_SHIFT) < 0) keys |= 1;
  if (GetKeyState(VK_CONTROL) < 0) keys |= 2;
  if (GetKeyState(VK_MENU) < 0) keys |= 4;
  if (GetKeyState(VK_LWIN) < 0 || GetKeyState(VK_RWIN) < 0) keys |= 8;
  return keys;
}

/** The name browsers give a key (`KeyboardEvent.key`). */
std::string keyName(WPARAM vk, LPARAM l) {
  switch (vk) {
    case VK_RETURN: return "Enter";
    case VK_ESCAPE: return "Escape";
    case VK_TAB: return "Tab";
    case VK_BACK: return "Backspace";
    case VK_DELETE: return "Delete";
    case VK_INSERT: return "Insert";
    case VK_LEFT: return "ArrowLeft";
    case VK_RIGHT: return "ArrowRight";
    case VK_UP: return "ArrowUp";
    case VK_DOWN: return "ArrowDown";
    case VK_HOME: return "Home";
    case VK_END: return "End";
    case VK_PRIOR: return "PageUp";
    case VK_NEXT: return "PageDown";
    case VK_SHIFT:
    case VK_LSHIFT:
    case VK_RSHIFT: return "Shift";
    case VK_CONTROL:
    case VK_LCONTROL:
    case VK_RCONTROL: return "Control";
    case VK_MENU:
    case VK_LMENU:
    case VK_RMENU: return "Alt";
    case VK_LWIN:
    case VK_RWIN: return "Meta";
    case VK_CAPITAL: return "CapsLock";
    case VK_APPS: return "ContextMenu";
    case VK_SPACE: return " ";
    default: break;
  }
  if (vk >= VK_F1 && vk <= VK_F24) return "F" + std::to_string(vk - VK_F1 + 1);
  // A character: as typed with Shift and AltGr, but without Ctrl or Alt alone (Ctrl+A is "a").
  BYTE state[256];
  if (GetKeyboardState(state) == FALSE) return "Unidentified";
  const bool ctrl = (state[VK_CONTROL] & 0x80) != 0;
  const bool alt = (state[VK_MENU] & 0x80) != 0;
  if (ctrl != alt) {
    for (const int k : {VK_CONTROL, VK_LCONTROL, VK_RCONTROL, VK_MENU, VK_LMENU, VK_RMENU}) {
      state[k] = 0;
    }
  }
  wchar_t buffer[8];
  // Flag 4: the keyboard's state (dead keys) stays as it is.
  const int n = ToUnicode(static_cast<UINT>(vk), static_cast<UINT>((l >> 16) & 0xff), state,
                          buffer, 8, 4);
  if (n < 0) return "Dead";
  if (n == 0 || buffer[0] < 0x20) return "Unidentified";
  return utf8(buffer, n);
}

}  // namespace

struct GlWindow::Impl {
  HWND window = nullptr;
  HDC dc = nullptr;
  HGLRC context = nullptr;
  render::Gl gl;
  SwapInterval swapInterval = nullptr;
  bool closed = false;
  WindowEvents* events = nullptr;
  bool fullscreen = false;
  WINDOWPLACEMENT placement{sizeof(WINDOWPLACEMENT)};
  DWORD style = 0;

  ~Impl() {
    if (context != nullptr) {
      wglMakeCurrent(nullptr, nullptr);
      wglDeleteContext(context);
    }
    if (dc != nullptr) ReleaseDC(window, dc);
    if (window != nullptr) DestroyWindow(window);
  }

  double density() const {
    const UINT dpi = window == nullptr ? 96 : GetDpiForWindow(window);
    return dpi > 0 ? dpi / 96.0 : 1.0;
  }

  void reportSize() {
    if (events == nullptr) return;
    RECT r;
    GetClientRect(window, &r);
    events->resized(r.right - r.left, r.bottom - r.top, density());
  }

  /** A pointer message: where, which kind, which button. */
  bool pointer(int phase, WPARAM w, LPARAM l) {
    if (events == nullptr) return false;
    const UINT32 id = GET_POINTERID_WPARAM(w);
    POINTER_INPUT_TYPE type = PT_POINTER;
    GetPointerType(id, &type);
    const int kind = type == PT_TOUCH ? 1 : type == PT_PEN ? 2 : 0;
    POINT p{GET_X_LPARAM(l), GET_Y_LPARAM(l)};
    ScreenToClient(window, &p);
    int button = 0;
    POINTER_INFO info{};
    if (GetPointerInfo(id, &info) != FALSE) {
      switch (info.ButtonChangeType) {
        case POINTER_CHANGE_SECONDBUTTON_DOWN:
        case POINTER_CHANGE_SECONDBUTTON_UP: button = 2; break;
        case POINTER_CHANGE_THIRDBUTTON_DOWN:
        case POINTER_CHANGE_THIRDBUTTON_UP: button = 1; break;
        case POINTER_CHANGE_FOURTHBUTTON_DOWN:
        case POINTER_CHANGE_FOURTHBUTTON_UP: button = 3; break;
        case POINTER_CHANGE_FIFTHBUTTON_DOWN:
        case POINTER_CHANGE_FIFTHBUTTON_UP: button = 4; break;
        default: break;
      }
    }
    // A mouse keeps its gesture when it leaves the window while a button is down.
    if (kind == 0 && phase == 0) SetCapture(window);
    if (kind == 0 && phase == 2) ReleaseCapture();
    events->pointer(phase, static_cast<int>(id), p.x, p.y, kind, button, heldKeys());
    return true;
  }

  static LRESULT CALLBACK handle(HWND window, UINT message, WPARAM w, LPARAM l) {
    auto* self = reinterpret_cast<Impl*>(GetWindowLongPtrW(window, GWLP_USERDATA));
    if (self == nullptr) return DefWindowProcW(window, message, w, l);
    WindowEvents* events = self->events;
    switch (message) {
      case WM_CLOSE:
        self->closed = true;
        return 0;
      case WM_ERASEBKGND:
        return 1;
      case WM_SIZE:
        self->reportSize();
        if (events != nullptr) events->paint();
        return 0;
      case WM_DPICHANGED: {
        const RECT* r = reinterpret_cast<const RECT*>(l);
        SetWindowPos(window, nullptr, r->left, r->top, r->right - r->left, r->bottom - r->top,
                     SWP_NOZORDER | SWP_NOACTIVATE);
        self->reportSize();
        return 0;
      }
      case WM_ENTERSIZEMOVE:
        SetTimer(window, kPaintTimer, 15, nullptr);
        return 0;
      case WM_EXITSIZEMOVE:
        KillTimer(window, kPaintTimer);
        return 0;
      case WM_TIMER:
        if (w == kPaintTimer && events != nullptr) events->paint();
        return 0;
      case WM_POINTERDOWN:
        if (self->pointer(0, w, l)) return 0;
        break;
      case WM_POINTERUPDATE:
        if (self->pointer(1, w, l)) return 0;
        break;
      case WM_POINTERUP:
        if (self->pointer(2, w, l)) return 0;
        break;
      case WM_POINTERCAPTURECHANGED:
        if (self->pointer(3, w, l)) return 0;
        break;
      case WM_POINTERLEAVE:
        if (self->pointer(4, w, l)) return 0;
        break;
      case WM_MOUSEWHEEL:
      case WM_MOUSEHWHEEL: {
        if (events == nullptr) break;
        POINT p{GET_X_LPARAM(l), GET_Y_LPARAM(l)};
        ScreenToClient(window, &p);
        // One notch is 100 px of a 96 dpi screen, as in browsers; forward scrolls up.
        const double notches = GET_WHEEL_DELTA_WPARAM(w) / static_cast<double>(WHEEL_DELTA);
        const double px = 100 * self->density();
        if (message == WM_MOUSEWHEEL) events->wheel(p.x, p.y, 0, -notches * px);
        else events->wheel(p.x, p.y, notches * px, 0);
        return 0;
      }
      case WM_KEYDOWN:
      case WM_SYSKEYDOWN:
      case WM_KEYUP:
      case WM_SYSKEYUP: {
        const bool down = message == WM_KEYDOWN || message == WM_SYSKEYDOWN;
        // Alt+F4 closes the window, as everywhere.
        if (w == VK_F4 && (GetKeyState(VK_MENU) < 0)) break;
        if (events == nullptr) break;
        events->key(down, keyName(w, l), heldKeys(), down && (l & (1 << 30)) != 0);
        return 0;
      }
      case WM_SYSCHAR:
      case WM_CHAR:
        // Keys arrive as WM_KEYDOWN; without this, Alt and a letter would beep.
        if (events != nullptr) return 0;
        break;
      default:
        break;
    }
    return DefWindowProcW(window, message, w, l);
  }
};

GlWindow::GlWindow(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}
void* GlWindow::glFunction(const char* name) { return address(name); }
GlWindow::~GlWindow() = default;
const render::Gl& GlWindow::gl() const { return impl_->gl; }

std::unique_ptr<GlWindow::Impl> GlWindow::open(const wchar_t* title, int width, int height,
                                               unsigned long style, WindowEvents* events,
                                               std::string& error) {
  auto impl = std::make_unique<GlWindow::Impl>();
  impl->events = events;
  static const wchar_t* const name = L"HmiCraftNative";
  const HINSTANCE instance = GetModuleHandleW(nullptr);
  static const bool registered = [&] {
    WNDCLASSW c{};
    c.style = CS_OWNDC;
    c.lpfnWndProc = GlWindow::Impl::handle;
    c.hInstance = instance;
    c.hCursor = LoadCursorW(nullptr, reinterpret_cast<LPCWSTR>(IDC_ARROW));
    c.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
    c.lpszClassName = name;
    return RegisterClassW(&c) != 0;
  }();
  if (!registered) {
    error = "cannot register the window class";
    return nullptr;
  }
  RECT r{0, 0, width, height};
  AdjustWindowRect(&r, style, FALSE);
  impl->style = style;
  impl->window = CreateWindowW(name, title, style, CW_USEDEFAULT, CW_USEDEFAULT, r.right - r.left,
                               r.bottom - r.top, nullptr, nullptr, instance, nullptr);
  if (impl->window == nullptr) {
    error = "cannot open a window";
    return nullptr;
  }
  SetWindowLongPtrW(impl->window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(impl.get()));
  impl->dc = GetDC(impl->window);
  PIXELFORMATDESCRIPTOR pixel{};
  pixel.nSize = sizeof pixel;
  pixel.nVersion = 1;
  pixel.dwFlags = PFD_DRAW_TO_WINDOW | PFD_SUPPORT_OPENGL | PFD_DOUBLEBUFFER;
  pixel.iPixelType = PFD_TYPE_RGBA;
  pixel.cColorBits = 24;
  if (SetPixelFormat(impl->dc, ChoosePixelFormat(impl->dc, &pixel), &pixel) == FALSE) {
    error = "no pixel format for OpenGL";
    return nullptr;
  }
  // The modern context is asked for through an old one.
  const HGLRC old = wglCreateContext(impl->dc);
  wglMakeCurrent(impl->dc, old);
  const auto createContext = reinterpret_cast<CreateContextAttribs>(
      reinterpret_cast<void*>(wglGetProcAddress("wglCreateContextAttribsARB")));
  if (createContext != nullptr) {
    const int wanted[] = {kMajorVersion, 3, kMinorVersion, 0, kProfileMask, kEsProfile, 0};
    impl->context = createContext(impl->dc, nullptr, wanted);
  }
  wglMakeCurrent(nullptr, nullptr);
  wglDeleteContext(old);
  if (impl->context == nullptr || wglMakeCurrent(impl->dc, impl->context) == FALSE) {
    error = "the graphics driver has no OpenGL ES 3.0";
    return nullptr;
  }
  impl->swapInterval = reinterpret_cast<SwapInterval>(
      reinterpret_cast<void*>(wglGetProcAddress("wglSwapIntervalEXT")));
  if (const char* missing = impl->gl.load(address)) {
    error = std::string("the graphics driver lacks ") + missing;
    return nullptr;
  }
  return impl;
}

std::unique_ptr<GlWindow> GlWindow::create(const wchar_t* title, int width, int height,
                                           bool visible, std::string& error) {
  auto impl = open(title, width, height, WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX,
                   nullptr, error);
  if (impl == nullptr) return nullptr;
  if (visible) ShowWindow(impl->window, SW_SHOW);
  return std::unique_ptr<GlWindow>(new GlWindow(std::move(impl)));
}

std::unique_ptr<GlWindow> GlWindow::createForProgram(const wchar_t* title, WindowEvents* events,
                                                     std::string& error) {
  // Sharp on every screen, and told when the window moves to one of another density.
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  // Mouse, touch and pen all arrive as pointer messages, as in browsers.
  static const bool mouseAsPointer = EnableMouseInPointer(TRUE) != FALSE;
  (void)mouseAsPointer;
  auto impl = open(title, 640, 400, WS_OVERLAPPEDWINDOW, events, error);
  if (impl == nullptr) return nullptr;
  return std::unique_ptr<GlWindow>(new GlWindow(std::move(impl)));
}

void GlWindow::present(bool wait) {
  if (impl_->swapInterval != nullptr) impl_->swapInterval(wait ? 1 : 0);
  SwapBuffers(impl_->dc);
}

bool GlWindow::poll() {
  MSG m;
  while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE) != FALSE) {
    TranslateMessage(&m);
    DispatchMessageW(&m);
  }
  return !impl_->closed;
}

void GlWindow::wait(int ms) {
  MsgWaitForMultipleObjects(0, nullptr, FALSE, static_cast<DWORD>(ms), QS_ALLINPUT);
}

void GlWindow::show(int width, int height) {
  RECT r{0, 0, width, height};
  AdjustWindowRectExForDpi(&r, impl_->style, FALSE, 0, GetDpiForWindow(impl_->window));
  int areaWidth = 0, areaHeight = 0;
  workArea(areaWidth, areaHeight);
  RECT area{};
  SystemParametersInfoW(SPI_GETWORKAREA, 0, &area, 0);
  const int w = r.right - r.left;
  const int h = r.bottom - r.top;
  SetWindowPos(impl_->window, nullptr, area.left + (areaWidth - w) / 2,
               area.top + (areaHeight - h) / 2, w, h, SWP_NOZORDER);
  ShowWindow(impl_->window, SW_SHOW);
  SetForegroundWindow(impl_->window);
  impl_->reportSize();
}

void GlWindow::setTitle(const wchar_t* title) { SetWindowTextW(impl_->window, title); }

void GlWindow::setFullscreen(bool on) {
  Impl& i = *impl_;
  if (on == i.fullscreen) return;
  if (on) {
    GetWindowPlacement(i.window, &i.placement);
    MONITORINFO monitor{sizeof(MONITORINFO)};
    GetMonitorInfoW(MonitorFromWindow(i.window, MONITOR_DEFAULTTONEAREST), &monitor);
    SetWindowLongPtrW(i.window, GWL_STYLE, WS_POPUP | WS_VISIBLE);
    const RECT& r = monitor.rcMonitor;
    SetWindowPos(i.window, HWND_TOP, r.left, r.top, r.right - r.left, r.bottom - r.top,
                 SWP_FRAMECHANGED | SWP_NOOWNERZORDER);
  } else {
    SetWindowLongPtrW(i.window, GWL_STYLE, static_cast<LONG_PTR>(i.style | WS_VISIBLE));
    SetWindowPlacement(i.window, &i.placement);
    SetWindowPos(i.window, nullptr, 0, 0, 0, 0,
                 SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED | SWP_NOOWNERZORDER);
  }
  i.fullscreen = on;
  i.reportSize();
}

bool GlWindow::fullscreen() const { return impl_->fullscreen; }
bool GlWindow::minimized() const { return IsIconic(impl_->window) != FALSE; }

int GlWindow::width() const {
  RECT r;
  GetClientRect(impl_->window, &r);
  return r.right - r.left;
}

int GlWindow::height() const {
  RECT r;
  GetClientRect(impl_->window, &r);
  return r.bottom - r.top;
}

double GlWindow::density() const { return impl_->density(); }

void GlWindow::workArea(int& width, int& height) const {
  RECT area{};
  SystemParametersInfoW(SPI_GETWORKAREA, 0, &area, 0);
  width = area.right - area.left;
  height = area.bottom - area.top;
}

}  // namespace artz::platform
