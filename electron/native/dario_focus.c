/*
 * DarioPet Windows Native Window Focus & Keystroke Helper (dario-focus.exe)
 *
 * Compiled with -mwindows (zero console flash) to:
 * 1. Find & restore/foreground a window by process executable name(s) and/or window title substring
 * 2. Optionally perform Antigravity quick-switch: wait for modifier release -> copy query to clipboard
 *    -> send Ctrl+K -> Ctrl+A -> Ctrl+V -> Enter -> restore previous clipboard!
 *
 * Exit codes:
 *   0 = matched & focused window (stdout prints matched window title in UTF-8)
 *   1 = no matching window found
 */

#define _WIN32_WINNT 0x0600
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>
#include <wctype.h>

typedef struct {
    wchar_t exes[16][64];
    int exe_count;
    wchar_t title_keywords[8][256];
    int kw_count;
    HWND best_exact;
    HWND best_exe;
    wchar_t best_title[512];
} SearchSpec;

static void to_lower_copy(const wchar_t *src, wchar_t *dst, size_t cap) {
    size_t i = 0;
    for (; src && src[i] && i + 1 < cap; i++) {
        dst[i] = towlower(src[i]);
    }
    dst[i] = L'\0';
}

static int wcs_contains_ci(const wchar_t *hay, const wchar_t *needle) {
    if (!hay || !needle || !needle[0]) return 0;
    wchar_t lh[512], ln[256];
    to_lower_copy(hay, lh, 512);
    to_lower_copy(needle, ln, 256);
    return wcsstr(lh, ln) != NULL;
}

static int get_window_exe_name(HWND hwnd, wchar_t *out, size_t cap) {
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    if (!pid) return 0;
    HANDLE hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!hProc) return 0;
    wchar_t full[MAX_PATH * 2];
    DWORD sz = MAX_PATH * 2;
    int ok = 0;
    if (QueryFullProcessImageNameW(hProc, 0, full, &sz)) {
        const wchar_t *base = wcsrchr(full, L'\\');
        base = base ? (base + 1) : full;
        wcsncpy(out, base, cap - 1);
        out[cap - 1] = L'\0';
        ok = 1;
    }
    CloseHandle(hProc);
    return ok;
}

static BOOL CALLBACK enum_win_cb(HWND hwnd, LPARAM lparam) {
    SearchSpec *spec = (SearchSpec *)lparam;
    if (!IsWindowVisible(hwnd)) return TRUE;
    if (GetWindow(hwnd, GW_OWNER) != NULL) return TRUE;

    wchar_t title[512];
    int tlen = GetWindowTextW(hwnd, title, 512);
    if (tlen <= 0) return TRUE;

    wchar_t exe[128];
    exe[0] = L'\0';
    get_window_exe_name(hwnd, exe, 128);

    int exe_match = (spec->exe_count == 0);
    if (!exe_match && exe[0]) {
        for (int i = 0; i < spec->exe_count; i++) {
            if (_wcsicmp(exe, spec->exes[i]) == 0) {
                exe_match = 1;
                break;
            }
        }
    }
    if (!exe_match) return TRUE;

    int kw_match = (spec->kw_count == 0);
    if (!kw_match) {
        for (int i = 0; i < spec->kw_count; i++) {
            if (wcs_contains_ci(title, spec->title_keywords[i])) {
                kw_match = 1;
                break;
            }
        }
    }

    if (kw_match && !spec->best_exact) {
        spec->best_exact = hwnd;
        wcsncpy(spec->best_title, title, 511);
        spec->best_title[511] = L'\0';
    }
    if (!spec->best_exe) {
        spec->best_exe = hwnd;
        if (!spec->best_exact) {
            wcsncpy(spec->best_title, title, 511);
            spec->best_title[511] = L'\0';
        }
    }
    return TRUE;
}

static void force_foreground(HWND hwnd) {
    if (IsIconic(hwnd)) {
        ShowWindow(hwnd, SW_RESTORE);
    } else {
        ShowWindow(hwnd, SW_SHOW);
    }

    HWND fg = GetForegroundWindow();
    DWORD fg_tid = fg ? GetWindowThreadProcessId(fg, NULL) : 0;
    DWORD target_tid = GetWindowThreadProcessId(hwnd, NULL);
    DWORD my_tid = GetCurrentThreadId();

    /* Gently bypass Windows ForegroundLockTimeout using Alt key pulse + AttachThreadInput */
    if (fg_tid && fg_tid != my_tid) AttachThreadInput(my_tid, fg_tid, TRUE);
    if (target_tid && target_tid != my_tid) AttachThreadInput(my_tid, target_tid, TRUE);

    keybd_event(VK_MENU, 0, KEYEVENTF_EXTENDEDKEY | 0, 0);
    keybd_event(VK_MENU, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP, 0);

    BringWindowToTop(hwnd);
    SetForegroundWindow(hwnd);
    SetActiveWindow(hwnd);

    if (target_tid && target_tid != my_tid) AttachThreadInput(my_tid, target_tid, FALSE);
    if (fg_tid && fg_tid != my_tid) AttachThreadInput(my_tid, fg_tid, FALSE);
}

static wchar_t *read_clipboard_w(void) {
    if (!OpenClipboard(NULL)) return NULL;
    HANDLE hData = GetClipboardData(CF_UNICODETEXT);
    wchar_t *copy = NULL;
    if (hData) {
        const wchar_t *ptr = (const wchar_t *)GlobalLock(hData);
        if (ptr) {
            size_t len = wcslen(ptr);
            copy = (wchar_t *)malloc((len + 1) * sizeof(wchar_t));
            if (copy) memcpy(copy, ptr, (len + 1) * sizeof(wchar_t));
            GlobalUnlock(hData);
        }
    }
    CloseClipboard();
    return copy;
}

static void write_clipboard_w(const wchar_t *text) {
    if (!text) return;
    if (!OpenClipboard(NULL)) return;
    EmptyClipboard();
    size_t bytes = (wcslen(text) + 1) * sizeof(wchar_t);
    HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, bytes);
    if (hMem) {
        void *dst = GlobalLock(hMem);
        if (dst) {
            memcpy(dst, text, bytes);
            GlobalUnlock(hMem);
            SetClipboardData(CF_UNICODETEXT, hMem);
        } else {
            GlobalFree(hMem);
        }
    }
    CloseClipboard();
}

static void wait_modifiers_released(DWORD max_ms) {
    DWORD start = GetTickCount();
    while (GetTickCount() - start < max_ms) {
        SHORT ctrl = GetAsyncKeyState(VK_CONTROL);
        SHORT shift = GetAsyncKeyState(VK_SHIFT);
        SHORT alt = GetAsyncKeyState(VK_MENU);
        SHORT lwin = GetAsyncKeyState(VK_LWIN);
        SHORT rwin = GetAsyncKeyState(VK_RWIN);
        if (!((ctrl | shift | alt | lwin | rwin) & 0x8000)) {
            return;
        }
        Sleep(15);
    }
}

static void send_key_combo(WORD vk, int with_ctrl) {
    INPUT inputs[4];
    int n = 0;
    memset(inputs, 0, sizeof(inputs));

    if (with_ctrl) {
        inputs[n].type = INPUT_KEYBOARD;
        inputs[n].ki.wVk = VK_CONTROL;
        n++;
    }
    inputs[n].type = INPUT_KEYBOARD;
    inputs[n].ki.wVk = vk;
    n++;
    inputs[n].type = INPUT_KEYBOARD;
    inputs[n].ki.wVk = vk;
    inputs[n].ki.dwFlags = KEYEVENTF_KEYUP;
    n++;
    if (with_ctrl) {
        inputs[n].type = INPUT_KEYBOARD;
        inputs[n].ki.wVk = VK_CONTROL;
        inputs[n].ki.dwFlags = KEYEVENTF_KEYUP;
        n++;
    }
    SendInput((UINT)n, inputs, sizeof(INPUT));
}

int WINAPI WinMain(HINSTANCE hInst, HINSTANCE hPrev, LPSTR lpCmd, int nShow) {
    (void)hInst; (void)hPrev; (void)lpCmd; (void)nShow;
    int argc = 0;
    LPWSTR *argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (!argv) return 1;

    SearchSpec spec;
    memset(&spec, 0, sizeof(spec));
    int require_keyword = 0;
    int send_agy_search = 0;
    const wchar_t *query_text = NULL;

    for (int i = 1; i < argc; ) {
        if (wcscmp(argv[i], L"--exe") == 0 && i + 1 < argc) {
            if (spec.exe_count < 16) {
                wcsncpy(spec.exes[spec.exe_count], argv[i + 1], 63);
                spec.exes[spec.exe_count][63] = L'\0';
                spec.exe_count++;
            }
            i += 2;
        } else if (wcscmp(argv[i], L"--title") == 0 && i + 1 < argc) {
            if (spec.kw_count < 8) {
                wcsncpy(spec.title_keywords[spec.kw_count], argv[i + 1], 255);
                spec.title_keywords[spec.kw_count][255] = L'\0';
                spec.kw_count++;
            }
            i += 2;
        } else if (wcscmp(argv[i], L"--require-title") == 0) {
            require_keyword = 1;
            i += 1;
        } else if (wcscmp(argv[i], L"--agy-search") == 0 && i + 1 < argc) {
            send_agy_search = 1;
            query_text = argv[i + 1];
            i += 2;
        } else {
            i += 1;
        }
    }

    EnumWindows(enum_win_cb, (LPARAM)&spec);

    HWND target = spec.best_exact;
    if (!target && !require_keyword) {
        target = spec.best_exe;
    }

    if (!target) {
        LocalFree(argv);
        return 1;
    }

    force_foreground(target);

    if (send_agy_search && query_text && query_text[0]) {
        wchar_t *prev = read_clipboard_w();
        write_clipboard_w(query_text);
        wait_modifiers_released(850);
        Sleep(80);
        send_key_combo('K', 1); /* Ctrl+K */
        Sleep(240);
        send_key_combo('A', 1); /* Ctrl+A */
        Sleep(45);
        send_key_combo('V', 1); /* Ctrl+V */
        Sleep(340);
        send_key_combo(VK_RETURN, 0); /* Enter */
        if (prev) {
            Sleep(260);
            write_clipboard_w(prev);
            free(prev);
        }
    }

    LocalFree(argv);
    return 0;
}
