#pragma once
/**
 * A sampling profiler for proofs on Windows: a second thread stops the measured one about once a
 * millisecond, notes its call stack and lets it go on. `report` names the functions (with the
 * program's .pdb, `build.mjs --symbols`) and prints where the time went: in the function itself
 * (self) and in it with what it calls (total).
 */
#ifdef _WIN32
#include <windows.h>

#include <dbghelp.h>
#include <timeapi.h>

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <map>
#include <set>
#include <string>
#include <thread>
#include <vector>

#pragma comment(lib, "dbghelp.lib")
#pragma comment(lib, "winmm.lib")

namespace proof {

class Sampler {
 public:
  /** Starts sampling the thread that calls it. */
  void start() {
    DuplicateHandle(GetCurrentProcess(), GetCurrentThread(), GetCurrentProcess(), &target_,
                    THREAD_ALL_ACCESS, FALSE, 0);
    // Room for every sample before the measured thread runs: nothing may ask for memory while
    // it stands still, as it may hold the lock of the heap.
    frames_.assign(kRoom, 0);
    thread_ = std::thread([this] {
      timeBeginPeriod(1);
      while (!stop_) {
        Sleep(1);
        if (SuspendThread(target_) == static_cast<DWORD>(-1)) continue;
        CONTEXT c{};
        c.ContextFlags = CONTEXT_FULL;
        if (GetThreadContext(target_, &c) != FALSE) walk(c);
        ResumeThread(target_);
      }
      timeEndPeriod(1);
    });
  }

  void stop() {
    stop_ = true;
    if (thread_.joinable()) thread_.join();
    CloseHandle(target_);
  }

  /** Prints the `count` functions with the most samples, by self and by total. */
  void report(int count) {
    HANDLE process = GetCurrentProcess();
    SymSetOptions(SYMOPT_UNDNAME | SYMOPT_DEFERRED_LOADS);
    SymInitialize(process, nullptr, TRUE);
    std::map<DWORD64, std::string> names;
    const auto nameOf = [&](DWORD64 address) -> const std::string& {
      auto it = names.find(address);
      if (it != names.end()) return it->second;
      alignas(SYMBOL_INFO) char buffer[sizeof(SYMBOL_INFO) + 512];
      auto* symbol = reinterpret_cast<SYMBOL_INFO*>(buffer);
      symbol->SizeOfStruct = sizeof(SYMBOL_INFO);
      symbol->MaxNameLen = 511;
      DWORD64 offset = 0;
      std::string name = SymFromAddr(process, address, &offset, symbol) != FALSE
                             ? std::string(symbol->Name)
                             : "?";
      return names.emplace(address, name).first->second;
    };
    std::map<std::string, int> self, total;
    int samples = 0;
    for (size_t at = 0; at < used_;) {
      const size_t depth = static_cast<size_t>(frames_[at++]);
      if (depth == 0) continue;
      samples++;
      self[nameOf(frames_[at])]++;
      std::set<std::string> seen;
      for (size_t i = 0; i < depth; i++) {
        const std::string& n = nameOf(frames_[at + i]);
        if (seen.insert(n).second) total[n]++;
      }
      at += depth;
    }
    const auto print = [&](const char* title, const std::map<std::string, int>& counts) {
      std::vector<std::pair<int, std::string>> list;
      for (const auto& [name, n] : counts) list.push_back({n, name});
      std::sort(list.rbegin(), list.rend());
      std::fprintf(stderr, "%s (%d samples)\n", title, samples);
      for (int i = 0; i < count && i < static_cast<int>(list.size()); i++) {
        std::fprintf(stderr, "  %5.1f %%  %s\n", 100.0 * list[i].first / std::max(1, samples),
                     list[i].second.substr(0, 150).c_str());
      }
    };
    print("Self", self);
    print("Total", total);
    // Who calls the functions named in ARTZ_CALLERS (separated by `;`), with what share; with
    // ARTZ_CALLER_DEPTH=<n>, the n functions above each (`a < b < c`).
    char depthText[16] = {};
    size_t chain = 1;
    if (GetEnvironmentVariableA("ARTZ_CALLER_DEPTH", depthText, sizeof depthText) > 0) {
      chain = static_cast<size_t>(std::max(1, std::atoi(depthText)));
    }
    char wanted[1024] = {};
    if (GetEnvironmentVariableA("ARTZ_CALLERS", wanted, sizeof wanted) > 0) {
      std::string list = wanted;
      for (size_t start = 0; start < list.size();) {
        const size_t end = std::min(list.find(';', start), list.size());
        const std::string callee = list.substr(start, end - start);
        start = end + 1;
        std::map<std::string, int> callers;
        for (size_t at = 0; at < used_;) {
          const size_t depth = static_cast<size_t>(frames_[at++]);
          for (size_t i = 0; i + 1 < depth; i++) {
            if (nameOf(frames_[at + i]) == callee) {
              std::string who;
              for (size_t j = 1; j <= chain && i + j < depth; j++) {
                std::string name = nameOf(frames_[at + i + j]);
                // Short names: the part after the last `::` of the name without its arguments.
                const size_t paren = name.find('<');
                if (chain > 1 && paren != std::string::npos && paren > 0) name = name.substr(0, paren);
                const size_t colon = name.rfind("::");
                if (chain > 1 && colon != std::string::npos) name = name.substr(colon + 2);
                who += (j > 1 ? " < " : "") + name;
              }
              callers[who]++;
              break;
            }
          }
          at += depth;
        }
        print(("Callers of " + callee).c_str(), callers);
      }
    }
    SymCleanup(process);
  }

 private:
  static constexpr size_t kRoom = 1 << 24;
  static constexpr int kDepth = 96;

  /** Unwinds the stopped thread without asking for memory. */
  void walk(CONTEXT c) {
    if (used_ + kDepth + 1 >= frames_.size()) return;
    const size_t head = used_++;
    size_t depth = 0;
    for (; depth < kDepth && c.Rip != 0; depth++) {
      frames_[used_++] = c.Rip;
      DWORD64 base = 0;
      PRUNTIME_FUNCTION fn = RtlLookupFunctionEntry(c.Rip, &base, nullptr);
      if (fn == nullptr) {
        // A leaf function: the return address is on top of the stack.
        c.Rip = *reinterpret_cast<DWORD64*>(c.Rsp);
        c.Rsp += 8;
        continue;
      }
      void* data = nullptr;
      DWORD64 frame = 0;
      RtlVirtualUnwind(UNW_FLAG_NHANDLER, base, c.Rip, fn, &c, &data, &frame, nullptr);
    }
    frames_[head] = depth;
  }

  HANDLE target_ = nullptr;
  std::thread thread_;
  std::atomic<bool> stop_{false};
  std::vector<DWORD64> frames_;
  size_t used_ = 0;
};

}  // namespace proof
#endif
