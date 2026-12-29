/*
 * DarioPet Windows Native Hook Reporter (dario-hook.exe)
 *
 * Ultra-fast (<5ms) zero-dependency Win32/WinSock2 CLI that:
 * - Reads Unicode command-line arguments (UTF-16 -> UTF-8) cleanly
 * - Reads optional JSON stdin (Claude Code / Antigravity / Cursor / Gemini CLI / Windsurf)
 * - Collects Windows terminal / IDE host environment hints
 * - POSTs payload to http://127.0.0.1:<port>/api/hook with strict 200ms timeout
 * - Always exits 0 silently (printing "{}\n" when --json-ack is passed)
 */

#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>
#include <io.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    char *data;
    size_t len;
    size_t cap;
} StrBuf;

static void sb_init(StrBuf *sb, size_t initial_cap) {
    sb->cap = initial_cap > 64 ? initial_cap : 64;
    sb->data = (char *)malloc(sb->cap);
    sb->len = 0;
    if (sb->data) sb->data[0] = '\0';
}

static void sb_reserve(StrBuf *sb, size_t extra) {
    if (!sb->data) return;
    if (sb->len + extra + 1 <= sb->cap) return;
    size_t next = sb->cap * 2;
    while (next < sb->len + extra + 1) next *= 2;
    char *p = (char *)realloc(sb->data, next);
    if (!p) return;
    sb->data = p;
    sb->cap = next;
}

static void sb_append_mem(StrBuf *sb, const char *s, size_t n) {
    if (!sb->data || !s || n == 0) return;
    sb_reserve(sb, n);
    if (sb->len + n + 1 > sb->cap) return;
    memcpy(sb->data + sb->len, s, n);
    sb->len += n;
    sb->data[sb->len] = '\0';
}

static void sb_append(StrBuf *sb, const char *s) {
    if (s) sb_append_mem(sb, s, strlen(s));
}

static void sb_append_json_str(StrBuf *sb, const char *s) {
    if (!s) {
        sb_append(sb, "null");
        return;
    }
    sb_append_mem(sb, "\"", 1);
    for (const unsigned char *p = (const unsigned char *)s; *p; ++p) {
        unsigned char c = *p;
        switch (c) {
            case '"':  sb_append_mem(sb, "\\\"", 2); break;
            case '\\': sb_append_mem(sb, "\\\\", 2); break;
            case '\b': sb_append_mem(sb, "\\b", 2); break;
            case '\f': sb_append_mem(sb, "\\f", 2); break;
            case '\n': sb_append_mem(sb, "\\n", 2); break;
            case '\r': sb_append_mem(sb, "\\r", 2); break;
            case '\t': sb_append_mem(sb, "\\t", 2); break;
            default:
                if (c < 0x20) {
                    char esc[8];
                    snprintf(esc, sizeof(esc), "\\u%04x", c);
                    sb_append(sb, esc);
                } else {
                    sb_append_mem(sb, (const char *)p, 1);
                }
                break;
        }
    }
    sb_append_mem(sb, "\"", 1);
}

static char *wide_to_utf8(const wchar_t *w) {
    if (!w) return NULL;
    int needed = WideCharToMultiByte(CP_UTF8, 0, w, -1, NULL, 0, NULL, NULL);
    if (needed <= 0) return NULL;
    char *out = (char *)malloc((size_t)needed);
    if (!out) return NULL;
    WideCharToMultiByte(CP_UTF8, 0, w, -1, out, needed, NULL, NULL);
    return out;
}

static char *get_env_utf8(const wchar_t *name) {
    DWORD needed = GetEnvironmentVariableW(name, NULL, 0);
    if (needed == 0) return NULL;
    wchar_t *wbuf = (wchar_t *)malloc(sizeof(wchar_t) * (needed + 1));
    if (!wbuf) return NULL;
    DWORD got = GetEnvironmentVariableW(name, wbuf, needed);
    if (got == 0 || got >= needed) {
        free(wbuf);
        return NULL;
    }
    wbuf[got] = L'\0';
    char *utf8 = wide_to_utf8(wbuf);
    free(wbuf);
    return utf8;
}

static char *get_cwd_utf8(void) {
    DWORD needed = GetCurrentDirectoryW(0, NULL);
    if (needed == 0) return NULL;
    wchar_t *wbuf = (wchar_t *)malloc(sizeof(wchar_t) * (needed + 1));
    if (!wbuf) return NULL;
    DWORD got = GetCurrentDirectoryW(needed, wbuf);
    if (got == 0) {
        free(wbuf);
        return NULL;
    }
    wbuf[got] = L'\0';
    char *utf8 = wide_to_utf8(wbuf);
    free(wbuf);
    return utf8;
}

static const char *skip_ws(const char *s) {
    while (s && (*s == ' ' || *s == '\t' || *s == '\r' || *s == '\n')) s++;
    return s;
}

typedef struct {
    HANDLE hIn;
    char *buf;
    size_t max_bytes;
    volatile size_t total;
    volatile int done;
} StdinReadCtx;

static DWORD WINAPI stdin_reader_thread(LPVOID param) {
    StdinReadCtx *ctx = (StdinReadCtx *)param;
    while (ctx->total < ctx->max_bytes) {
        DWORD got = 0;
        DWORD want = (DWORD)(ctx->max_bytes - ctx->total);
        if (want > 4096) want = 4096;
        BOOL ok = ReadFile(ctx->hIn, ctx->buf + ctx->total, want, &got, NULL);
        if (!ok || got == 0) break;
        ctx->total += (size_t)got;
    }
    ctx->done = 1;
    return 0;
}

static char *read_stdin_json(void) {
    HANDLE hIn = GetStdHandle(STD_INPUT_HANDLE);
    if (hIn == INVALID_HANDLE_VALUE || hIn == NULL) return NULL;
    DWORD ftype = GetFileType(hIn);
    if (ftype == FILE_TYPE_CHAR || ftype == FILE_TYPE_UNKNOWN) return NULL;

    const size_t MAX_BYTES = 65536;
    char *buf = (char *)malloc(MAX_BYTES + 1);
    if (!buf) return NULL;

    /* For named/anonymous pipes, wait briefly via PeekNamedPipe first so an
       inherited idle pipe never stalls the process! */
    if (ftype == FILE_TYPE_PIPE) {
        DWORD avail = 0;
        int got_data = 0;
        for (int attempt = 0; attempt < 5; attempt++) {
            BOOL ok = PeekNamedPipe(hIn, NULL, 0, NULL, &avail, NULL);
            if (!ok) {
                /* Broken/closed pipe => no data */
                free(buf);
                return NULL;
            }
            if (avail > 0) {
                got_data = 1;
                break;
            }
            Sleep(5);
        }
        if (!got_data) {
            free(buf);
            return NULL;
        }
    }

    StdinReadCtx *ctx = (StdinReadCtx *)calloc(1, sizeof(StdinReadCtx));
    if (!ctx) {
        free(buf);
        return NULL;
    }
    ctx->hIn = hIn;
    ctx->buf = buf;
    ctx->max_bytes = MAX_BYTES;

    HANDLE th = CreateThread(NULL, 0, stdin_reader_thread, ctx, 0, NULL);
    if (!th) {
        free(ctx);
        free(buf);
        return NULL;
    }
    DWORD wait_rc = WaitForSingleObject(th, 120);
    size_t total = ctx->total;
    if (wait_rc != WAIT_OBJECT_0) {
        /* Copy out whatever arrived so far; leak ctx intentionally since blocked thread still references it until process exit */
        char *copy = (char *)malloc(total + 1);
        if (copy) {
            memcpy(copy, buf, total);
            copy[total] = '\0';
        }
        CloseHandle(th);
        if (!copy) return NULL;
        const char *trimmed = skip_ws(copy);
        if (!trimmed || trimmed[0] != '{') {
            free(copy);
            return NULL;
        }
        return copy;
    }
    CloseHandle(th);
    free(ctx);

    buf[total] = '\0';
    const char *trimmed = skip_ws(buf);
    if (!trimmed || trimmed[0] != '{') {
        free(buf);
        return NULL;
    }
    return buf;
}

static void post_http(unsigned short port, const char *body, size_t body_len) {
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return;

    SOCKET sock = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (sock == INVALID_SOCKET) {
        WSACleanup();
        return;
    }

    u_long nonblock = 1;
    ioctlsocket(sock, FIONBIO, &nonblock);

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port = htons(port);
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);

    int rc = connect(sock, (struct sockaddr *)&addr, sizeof(addr));
    if (rc == SOCKET_ERROR) {
        int err = WSAGetLastError();
        if (err != WSAEWOULDBLOCK && err != WSAEINPROGRESS) {
            closesocket(sock);
            WSACleanup();
            return;
        }
        fd_set wfds, efds;
        FD_ZERO(&wfds);
        FD_ZERO(&efds);
        FD_SET(sock, &wfds);
        FD_SET(sock, &efds);
        struct timeval tv;
        tv.tv_sec = 0;
        tv.tv_usec = 200000; /* 200ms connect timeout */
        int sel = select(0, NULL, &wfds, &efds, &tv);
        if (sel <= 0 || FD_ISSET(sock, &efds)) {
            closesocket(sock);
            WSACleanup();
            return;
        }
        int so_err = 0;
        int optlen = sizeof(so_err);
        if (getsockopt(sock, SOL_SOCKET, SO_ERROR, (char *)&so_err, &optlen) != 0 || so_err != 0) {
            closesocket(sock);
            WSACleanup();
            return;
        }
    }

    nonblock = 0;
    ioctlsocket(sock, FIONBIO, &nonblock);

    DWORD io_timeout = 250;
    setsockopt(sock, SOL_SOCKET, SO_SNDTIMEO, (const char *)&io_timeout, sizeof(io_timeout));
    setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, (const char *)&io_timeout, sizeof(io_timeout));

    char header[512];
    int hlen = snprintf(
        header,
        sizeof(header),
        "POST /api/hook HTTP/1.1\r\n"
        "Host: 127.0.0.1:%u\r\n"
        "Content-Type: application/json; charset=utf-8\r\n"
        "Content-Length: %lu\r\n"
        "Connection: close\r\n\r\n",
        (unsigned int)port,
        (unsigned long)body_len
    );
    if (hlen > 0) {
        send(sock, header, hlen, 0);
        size_t sent = 0;
        while (sent < body_len) {
            int n = send(sock, body + sent, (int)(body_len - sent), 0);
            if (n <= 0) break;
            sent += (size_t)n;
        }
        char resp[512];
        recv(sock, resp, sizeof(resp), 0);
    }

    closesocket(sock);
    WSACleanup();
}

int main(void) {
    int argc = 0;
    LPWSTR *wargv = CommandLineToArgvW(GetCommandLineW(), &argc);
    char **argv = NULL;
    if (wargv && argc > 0) {
        argv = (char **)calloc((size_t)argc, sizeof(char *));
        for (int i = 0; i < argc; i++) {
            argv[i] = wide_to_utf8(wargv[i]);
        }
    }

    const char *agent = "custom";
    const char *event = "start";
    const char *session_id = NULL;
    const char *title = NULL;
    const char *cwd_arg = NULL;
    long pid_val = -1;
    int json_ack = 0;
    unsigned short port = 47821;
    const char *positional_json = NULL;

    char *port_env = get_env_utf8(L"DARIO_PET_PORT");
    if (port_env) {
        long p = strtol(port_env, NULL, 10);
        if (p > 0 && p <= 65535) port = (unsigned short)p;
        free(port_env);
    }

    for (int i = 1; i < argc; ) {
        const char *a = argv[i] ? argv[i] : "";
        if ((strcmp(a, "--agent") == 0 || strcmp(a, "-a") == 0) && i + 1 < argc) {
            agent = argv[i + 1];
            i += 2;
        } else if ((strcmp(a, "--event") == 0 || strcmp(a, "-e") == 0) && i + 1 < argc) {
            event = argv[i + 1];
            i += 2;
        } else if ((strcmp(a, "--session") == 0 || strcmp(a, "-s") == 0) && i + 1 < argc) {
            session_id = argv[i + 1];
            i += 2;
        } else if ((strcmp(a, "--title") == 0 || strcmp(a, "-t") == 0) && i + 1 < argc) {
            title = argv[i + 1];
            i += 2;
        } else if (strcmp(a, "--cwd") == 0 && i + 1 < argc) {
            cwd_arg = argv[i + 1];
            i += 2;
        } else if (strcmp(a, "--pid") == 0 && i + 1 < argc) {
            pid_val = strtol(argv[i + 1], NULL, 10);
            i += 2;
        } else if (strcmp(a, "--port") == 0 && i + 1 < argc) {
            long p = strtol(argv[i + 1], NULL, 10);
            if (p > 0 && p <= 65535) port = (unsigned short)p;
            i += 2;
        } else if (strcmp(a, "--json-ack") == 0) {
            json_ack = 1;
            i += 1;
        } else if (i == 1 && (strcmp(a, "start") == 0 || strcmp(a, "end") == 0)) {
            event = a;
            i += 1;
        } else {
            const char *t = skip_ws(a);
            if (t && t[0] == '{') {
                positional_json = a;
            }
            i += 1;
        }
    }

    char *stdin_json = NULL;
    const char *raw_json = positional_json;
    if (!raw_json) {
        stdin_json = read_stdin_json();
        raw_json = stdin_json;
    }

    char *fallback_cwd = cwd_arg ? NULL : get_cwd_utf8();
    const char *effective_cwd = cwd_arg ? cwd_arg : fallback_cwd;

    const wchar_t *env_keys[] = {
        L"TERM_PROGRAM",
        L"WT_SESSION",
        L"WEZTERM_PANE",
        L"KITTY_WINDOW_ID",
        L"TMUX",
        L"TMUX_PANE",
        L"ITERM_SESSION_ID",
        L"ANTIGRAVITY_CONVERSATION_ID",
        L"ANTIGRAVITY_LS_ADDRESS",
        L"ANTIGRAVITY_CSRF_TOKEN",
        L"VSCODE_IPC_HOOK_CLI",
        L"VSCODE_PID",
        L"CODEX_THREAD_ID",
        L"CURSOR_TRACE_ID",
        L"WINDSURF_PID",
        NULL
    };

    StrBuf sb;
    sb_init(&sb, 1024);
    sb_append(&sb, "{");
    sb_append(&sb, "\"agent\":"); sb_append_json_str(&sb, agent);
    sb_append(&sb, ",\"event\":"); sb_append_json_str(&sb, event);
    sb_append(&sb, ",\"sessionId\":"); sb_append_json_str(&sb, session_id);
    sb_append(&sb, ",\"title\":"); sb_append_json_str(&sb, title);
    sb_append(&sb, ",\"cwd\":"); sb_append_json_str(&sb, effective_cwd);
    if (pid_val > 0) {
        char pbuf[32];
        snprintf(pbuf, sizeof(pbuf), ",\"pid\":%ld", pid_val);
        sb_append(&sb, pbuf);
    } else {
        sb_append(&sb, ",\"pid\":null");
    }
    if (raw_json) {
        sb_append(&sb, ",\"rawJson\":");
        sb_append_json_str(&sb, raw_json);
    }
    sb_append(&sb, ",\"env\":{");
    int first_env = 1;
    for (int k = 0; env_keys[k] != NULL; k++) {
        char *val = get_env_utf8(env_keys[k]);
        if (val && val[0] != '\0') {
            char *key_utf8 = wide_to_utf8(env_keys[k]);
            if (key_utf8) {
                if (!first_env) sb_append_mem(&sb, ",", 1);
                first_env = 0;
                sb_append_json_str(&sb, key_utf8);
                sb_append_mem(&sb, ":", 1);
                sb_append_json_str(&sb, val);
                free(key_utf8);
            }
        }
        if (val) free(val);
    }
    sb_append(&sb, "}}");

    if (sb.data && sb.len > 0) {
        post_http(port, sb.data, sb.len);
    }

    if (json_ack) {
        fputs("{}\n", stdout);
        fflush(stdout);
    }

    free(sb.data);
    free(stdin_json);
    free(fallback_cwd);
    if (argv) {
        for (int i = 0; i < argc; i++) free(argv[i]);
        free(argv);
    }
    if (wargv) LocalFree(wargv);
    return 0;
}
