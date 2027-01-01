//! iris-helper: native helper of Iris (Windows). Replaces the long-running PowerShell process from guide.js.
//!
//! Tasks:
//!  - Poll the controller's Guide button system-wide (XInput, every 40 ms), even when a game is in front
//!  - Bring Iris (or another window) to the front, despite Windows' foreground lock
//!  - Freeze and resume the game's processes (overlay menu over the game)
//!  - Process list, Steam's "Running" flag, minimize/restore game windows (instead of one PowerShell each)
//!  - Popup guard: hides Steam's small "Game starting..." window, 25 s after "popup" (instead of popup-guard.js)
//!
//! Communication only via stdin/stdout of the child process (no files in %TEMP%, no network):
//!   Iris -> helper (one line per command):
//!     front <hwnd>          bring the window to the front
//!     mode 1 | mode 0       1 = overlay mode: on Guide do NOT bring the Iris UI to the front itself
//!     suspend <pid,pid,...> freeze processes (NtSuspendProcess)
//!     resume                resume all frozen processes
//!     unfreeze <pid,...>    resume processes of an earlier run
//!     quit                  resume and exit
//!     cursor park|back      move the mouse pointer into the bottom right corner (overlay menu open) and back
//!     popup <name>\t<name>  arm the popup guard for 25 s; windows whose title contains one of the game names stay
//!   Requests with number <id>; the answer always ends with "done <id> <value>":
//!     ps <id>                         per process "row <id>\t<pid>\t<ppid>\t<name>\t<path>", then "done <id> <count>"
//!     steam <id> <appid>              "done <id> 1" if HKCU\Software\Valve\Steam\Apps\<appid> Running = 1, otherwise 0
//!     window <id> min|restore|close <pids>  minimize the main window / bring to front / close politely (WM_CLOSE);
//!                                           per process with a window "row <id>\t<pid>", then "done <id> <window count>"
//!   Helper -> Iris:
//!     ready <version> · guide <hwnd in front> · guidelong <hwnd in front> · guidelongup · row … · done …
//!     popup HID|KEEP|BIG <class> <w>x<h> [<title>]   (what the popup guard did with a Steam window)
//!
//! Safety net: if stdin ends (Iris quit or crashed), the helper resumes all frozen processes
//! and exits. Anything frozen stays frozen for at most 10 minutes. PIDs <= 4, the helper itself and
//! Iris are never frozen.

use std::time::{Duration, Instant};

const LONG: Duration = Duration::from_millis(500);
const MAX_FROZEN: Duration = Duration::from_secs(600);

/// What the Guide button just did
#[derive(Debug, PartialEq, Eq)]
enum Ev {
    /// just pressed (Iris then remembers the window that was in front)
    Press,
    /// pressed briefly and released
    Short,
    /// held long (once, as soon as the hold time is reached)
    Long,
    /// released after a long press
    LongUp,
}

/// State machine of the Guide button (pure, without Windows, so it is testable)
struct Guide {
    was: bool,
    t0: Instant,
    long: bool,
}

impl Guide {
    fn new(now: Instant) -> Self {
        Guide { was: false, t0: now, long: false }
    }
    fn step(&mut self, pressed: bool, now: Instant) -> Option<Ev> {
        let ev = match (pressed, self.was) {
            (true, false) => {
                self.t0 = now;
                self.long = false;
                Some(Ev::Press)
            }
            (true, true) if !self.long && now.duration_since(self.t0) >= LONG => {
                self.long = true;
                Some(Ev::Long)
            }
            (false, true) if self.long => Some(Ev::LongUp),
            (false, true) => Some(Ev::Short),
            _ => None,
        };
        self.was = pressed;
        ev
    }
}

/// "12, 34,x" -> [12, 34]; only valid numbers
fn parse_pids(s: &str) -> Vec<u32> {
    s.split(',').filter_map(|x| x.trim().parse::<u32>().ok()).collect()
}

/// May this PID be frozen? Never system (<= 4), the helper itself or Iris.
fn may_freeze(pid: u32, own: u32, iris: u32) -> bool {
    pid > 4 && pid != own && pid != iris
}

#[derive(Debug, PartialEq, Eq)]
enum Cmd {
    Front(isize),
    Mode(bool),
    Suspend(Vec<u32>),
    Resume,
    Unfreeze(Vec<u32>),
    Quit,
    Ps(u32),
    Steam(u32, u32),
    Window(u32, WinOp, Vec<u32>),
    Popup(Vec<String>),
    /// true = park the mouse pointer, false = put it back
    Cursor(bool),
}

/// What should happen to the main windows of processes
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum WinOp {
    Min,
    Restore,
    /// close politely (WM_CLOSE, like Alt+F4): the game can save and end cleanly
    Close,
}

/// Is this Call of Duty's prompt "Start in safe mode?" after an unclean exit? (text of the dialog; German and English)
fn is_safe_mode_question(text: &str) -> bool {
    let t = text.to_lowercase();
    t.contains("abgesicherten modus") || t.contains("safe mode")
}

/// Only letters and digits, lower case (makes window titles and game names comparable)
fn norm(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(|c| c.to_lowercase()).collect()
}

/// Does the title contain one of the game names (at least 4 characters)? The player must operate such dialogs.
fn is_game_window(title: &str, names: &[String]) -> bool {
    let t = norm(title);
    names.iter().map(|n| norm(n)).any(|k| k.chars().count() >= 4 && t.contains(&k))
}

#[derive(Debug, PartialEq, Eq)]
enum Verdict {
    /// small Steam window: hide
    Hide,
    /// small, but with the game name in the title: leave it
    Keep,
    /// large window (Steam itself, Big Picture): only report
    Big,
}

/// What to do with a visible Steam window? None = nothing (no size, already reported)
fn judge(w: i32, h: i32, title: &str, names: &[String], known_big: bool, known_kept: bool) -> Option<Verdict> {
    if w <= 0 || h <= 0 || known_kept {
        return None;
    }
    let small = w <= 800 && h <= 450;
    if !small {
        return if known_big { None } else { Some(Verdict::Big) };
    }
    Some(if is_game_window(title, names) { Verdict::Keep } else { Verdict::Hide })
}

/// Text for an answer line: tabs and line breaks would break the format
fn clean(s: &str) -> String {
    s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect()
}

fn parse_cmd(line: &str) -> Option<Cmd> {
    let line = line.trim();
    let (word, rest) = match line.split_once(' ') {
        Some((w, r)) => (w, r.trim()),
        None => (line, ""),
    };
    match word {
        "front" => rest.parse::<isize>().ok().filter(|h| *h != 0).map(Cmd::Front),
        "mode" => match rest {
            "1" => Some(Cmd::Mode(true)),
            "0" => Some(Cmd::Mode(false)),
            _ => None,
        },
        "suspend" => Some(Cmd::Suspend(parse_pids(rest))),
        "resume" => Some(Cmd::Resume),
        "unfreeze" => Some(Cmd::Unfreeze(parse_pids(rest))),
        "quit" => Some(Cmd::Quit),
        "cursor" => match rest {
            "park" => Some(Cmd::Cursor(true)),
            "back" => Some(Cmd::Cursor(false)),
            _ => None,
        },
        "ps" => rest.parse::<u32>().ok().map(Cmd::Ps),
        "steam" => {
            let (id, app) = rest.split_once(' ')?;
            let app = app.trim();
            if app.is_empty() || app.len() > 10 {
                return None;
            }
            Some(Cmd::Steam(id.parse().ok()?, app.parse().ok()?))
        }
        "window" => {
            let mut it = rest.splitn(3, ' ');
            let id = it.next()?.parse().ok()?;
            let op = match it.next()? {
                "min" => WinOp::Min,
                "restore" => WinOp::Restore,
                "close" => WinOp::Close,
                _ => return None,
            };
            Some(Cmd::Window(id, op, parse_pids(it.next().unwrap_or(""))))
        }
        "popup" => Some(Cmd::Popup(
            rest.split('\t').map(|n| clean(n).trim().chars().take(120).collect::<String>()).filter(|n| !n.is_empty()).take(5).collect(),
        )),
        _ => None,
    }
}

#[cfg(windows)]
mod win {
    #![allow(non_snake_case, clippy::upper_case_acronyms)]
    use std::ffi::c_void;

    pub type HWND = isize;
    type HANDLE = isize;
    type BOOL = i32;

    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    pub struct Gamepad {
        pub buttons: u16,
        lt: u8,
        rt: u8,
        lx: i16,
        ly: i16,
        rx: i16,
        ry: i16,
    }
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    pub struct State {
        packet: u32,
        pub pad: Gamepad,
    }
    pub type GetStateEx = unsafe extern "system" fn(u32, *mut State) -> u32;

    #[link(name = "user32")]
    extern "system" {
        fn SetForegroundWindow(h: HWND) -> BOOL;
        fn GetCursorPos(p: *mut Point) -> BOOL;
        fn SetCursorPos(x: i32, y: i32) -> BOOL;
        fn GetSystemMetrics(i: i32) -> i32;
        fn ShowWindow(h: HWND, cmd: i32) -> BOOL;
        fn BringWindowToTop(h: HWND) -> BOOL;
        fn IsIconic(h: HWND) -> BOOL;
        fn IsWindow(h: HWND) -> BOOL;
        fn GetForegroundWindow() -> HWND;
        fn GetWindowThreadProcessId(h: HWND, pid: *mut u32) -> u32;
        fn AttachThreadInput(a: u32, b: u32, attach: BOOL) -> BOOL;
        fn SwitchToThisWindow(h: HWND, alt_tab: BOOL);
        fn keybd_event(vk: u8, scan: u8, flags: u32, extra: usize);
        fn EnumWindows(cb: extern "system" fn(HWND, isize) -> BOOL, l: isize) -> BOOL;
        fn IsWindowVisible(h: HWND) -> BOOL;
        fn GetWindow(h: HWND, cmd: u32) -> HWND;
        fn GetParent(h: HWND) -> HWND;
        fn GetWindowRect(h: HWND, r: *mut Rect) -> BOOL;
        fn GetWindowTextW(h: HWND, s: *mut u16, n: i32) -> i32;
        fn GetClassNameW(h: HWND, s: *mut u16, n: i32) -> i32;
        fn ShowWindowAsync(h: HWND, cmd: i32) -> BOOL;
        fn PostMessageW(h: HWND, msg: u32, w: usize, l: isize) -> BOOL;
        fn GetDlgItem(h: HWND, id: i32) -> HWND;
        fn EnumChildWindows(h: HWND, cb: extern "system" fn(HWND, isize) -> BOOL, l: isize) -> BOOL;
        fn SetWinEventHook(min: u32, max: u32, module: isize, cb: extern "system" fn(isize, u32, HWND, i32, i32, u32, u32), pid: u32, tid: u32, flags: u32) -> isize;
        fn MsgWaitForMultipleObjects(n: u32, h: *const isize, all: BOOL, ms: u32, mask: u32) -> u32;
        fn PeekMessageW(m: *mut Msg, h: HWND, a: u32, b: u32, remove: u32) -> BOOL;
        fn TranslateMessage(m: *const Msg) -> BOOL;
        fn DispatchMessageW(m: *const Msg) -> isize;
    }

    #[repr(C)]
    #[derive(Default, Clone, Copy, PartialEq, Eq)]
    pub struct Point {
        x: i32,
        y: i32,
    }
    /// Move the mouse pointer into the bottom right corner of the main screen, where it is practically invisible.
    /// Returns where it was and where it is now, for cursor_back.
    pub fn cursor_park() -> Option<(Point, Point)> {
        unsafe {
            let (mut was, mut now) = (Point::default(), Point::default());
            if GetCursorPos(&mut was) == 0 {
                return None;
            }
            // SM_CXSCREEN, SM_CYSCREEN
            SetCursorPos(GetSystemMetrics(0) - 1, GetSystemMetrics(1) - 1);
            GetCursorPos(&mut now);
            Some((was, now))
        }
    }
    /// Put the pointer back, unless it has been moved in the meantime
    pub fn cursor_back((was, parked): (Point, Point)) {
        unsafe {
            let mut now = Point::default();
            if GetCursorPos(&mut now) != 0 && now == parked {
                SetCursorPos(was.x, was.y);
            }
        }
    }

    #[repr(C)]
    #[derive(Default)]
    struct Rect {
        l: i32,
        t: i32,
        r: i32,
        b: i32,
    }
    #[repr(C)]
    struct Msg {
        hwnd: HWND,
        msg: u32,
        w: usize,
        l: isize,
        time: u32,
        x: i32,
        y: i32,
    }
    #[link(name = "advapi32")]
    extern "system" {
        fn RegGetValueW(key: isize, sub: *const u16, value: *const u16, flags: u32, ty: *mut u32, data: *mut c_void, len: *mut u32) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentThreadId() -> u32;
        fn GetCurrentProcessId() -> u32;
        fn OpenProcess(access: u32, inherit: BOOL, pid: u32) -> HANDLE;
        fn CloseHandle(h: HANDLE) -> BOOL;
        fn LoadLibraryW(name: *const u16) -> isize;
        fn GetProcAddress(module: isize, name: *const u8) -> *const c_void;
        fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> HANDLE;
        fn Process32FirstW(snap: HANDLE, e: *mut ProcessEntry) -> BOOL;
        fn Process32NextW(snap: HANDLE, e: *mut ProcessEntry) -> BOOL;
        fn QueryFullProcessImageNameW(h: HANDLE, flags: u32, buf: *mut u16, len: *mut u32) -> BOOL;
    }

    #[repr(C)]
    struct ProcessEntry {
        size: u32,
        usage: u32,
        pid: u32,
        heap: usize,
        module: u32,
        threads: u32,
        ppid: u32,
        prio: i32,
        flags: u32,
        exe: [u16; 260],
    }
    #[link(name = "ntdll")]
    extern "system" {
        fn NtSuspendProcess(h: HANDLE) -> i32;
        fn NtResumeProcess(h: HANDLE) -> i32;
    }

    const PROCESS_SUSPEND_RESUME: u32 = 0x0800;
    const VK_MENU: u8 = 0x12;
    const KEYEVENTF_KEYUP: u32 = 2;
    const SW_RESTORE: i32 = 9;
    const SW_MINIMIZE: i32 = 6;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const TH32CS_SNAPPROCESS: u32 = 2;
    const INVALID_HANDLE: HANDLE = -1;
    const HKEY_CURRENT_USER: isize = 0x8000_0001u32 as i32 as isize;
    const RRF_RT_REG_DWORD: u32 = 0x10;
    const GW_OWNER: u32 = 4;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }
    fn from_wide(b: &[u16]) -> String {
        let n = b.iter().position(|c| *c == 0).unwrap_or(b.len());
        String::from_utf16_lossy(&b[..n])
    }

    /// Full path of the program file; empty if Windows does not reveal it (protected processes)
    fn image_path(pid: u32) -> String {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h == 0 {
                return String::new();
            }
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len) != 0;
            CloseHandle(h);
            if ok {
                String::from_utf16_lossy(&buf[..len as usize])
            } else {
                String::new()
            }
        }
    }

    /// All processes: (pid, ppid, name, path)
    pub fn processes() -> Vec<(u32, u32, String, String)> {
        let mut out = Vec::new();
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE || snap == 0 {
                return out;
            }
            let mut e: ProcessEntry = std::mem::zeroed();
            e.size = std::mem::size_of::<ProcessEntry>() as u32;
            let mut ok = Process32FirstW(snap, &mut e) != 0;
            while ok {
                let path = if e.pid > 4 { image_path(e.pid) } else { String::new() };
                out.push((e.pid, e.ppid, from_wide(&e.exe), path));
                ok = Process32NextW(snap, &mut e) != 0;
            }
            CloseHandle(snap);
        }
        out
    }

    /// Steam's flag HKCU\Software\Valve\Steam\Apps\<appid> Running == 1
    pub fn steam_running(appid: u32) -> bool {
        let sub = wide(&format!("Software\\Valve\\Steam\\Apps\\{appid}"));
        let val = wide("Running");
        let mut data = 0u32;
        let mut len = 4u32;
        let r = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, sub.as_ptr(), val.as_ptr(), RRF_RT_REG_DWORD, std::ptr::null_mut(), &mut data as *mut u32 as *mut c_void, &mut len)
        };
        r == 0 && data == 1
    }

    struct Find {
        pids: Vec<u32>,
        found: Vec<HWND>,
    }
    extern "system" fn collect(h: HWND, l: isize) -> BOOL {
        unsafe {
            let f = &mut *(l as *mut Find);
            if IsWindowVisible(h) != 0 && GetWindow(h, GW_OWNER) == 0 {
                let mut pid = 0u32;
                GetWindowThreadProcessId(h, &mut pid);
                if f.pids.contains(&pid) {
                    f.found.push(h);
                }
            }
        }
        1
    }
    /// Waits up to ms milliseconds and processes window messages meanwhile (needed for the WinEvent hook)
    pub fn pump(ms: u32) {
        unsafe {
            MsgWaitForMultipleObjects(0, std::ptr::null(), 0, ms, 0x04FF);
            let mut m: Msg = std::mem::zeroed();
            while PeekMessageW(&mut m, 0, 0, 0, 1) != 0 {
                TranslateMessage(&m);
                DispatchMessageW(&m);
            }
        }
    }

    // ---- Popup guard (state only in this thread; hook callbacks run in pump) ----
    use std::cell::RefCell;
    use std::collections::{HashMap, HashSet};
    use std::time::{Duration, Instant};

    #[derive(Default)]
    struct Popup {
        until: Option<Instant>,
        names: Vec<String>,
        big: HashSet<HWND>,
        kept: HashSet<HWND>,
        /// just hidden (ShowWindowAsync acts with a delay): do not report again right away
        hidden: HashMap<HWND, Instant>,
        procs: HashMap<u32, String>,
        out: Vec<String>,
    }
    thread_local! {
        static POPUP: RefCell<Popup> = RefCell::new(Popup::default());
    }
    fn popup_active() -> bool {
        POPUP.with(|p| p.try_borrow().map(|p| p.until.is_some_and(|u| Instant::now() < u)).unwrap_or(false))
    }
    pub fn popup_arm(names: Vec<String>) {
        POPUP.with(|p| {
            let mut p = p.borrow_mut();
            p.until = Some(Instant::now() + Duration::from_secs(25));
            p.names = names;
        });
    }
    /// collected reports ("HID …", "KEEP …", "BIG …")
    pub fn popup_take() -> Vec<String> {
        POPUP.with(|p| p.try_borrow_mut().map(|mut p| std::mem::take(&mut p.out)).unwrap_or_default())
    }
    fn text(h: HWND, class: bool) -> String {
        let mut b = [0u16; 256];
        let n = unsafe { if class { GetClassNameW(h, b.as_mut_ptr(), 256) } else { GetWindowTextW(h, b.as_mut_ptr(), 256) } };
        String::from_utf16_lossy(&b[..n.max(0) as usize])
    }
    fn handle(h: HWND) {
        unsafe {
            if IsWindowVisible(h) == 0 || GetParent(h) != 0 {
                return;
            }
        }
        POPUP.with(|cell| {
            let Ok(mut p) = cell.try_borrow_mut() else { return };   // already busy (nested callback)
            let mut pid = 0u32;
            unsafe { GetWindowThreadProcessId(h, &mut pid) };
            if p.procs.len() > 500 {
                p.procs.clear();
            }
            let name = p
                .procs
                .entry(pid)
                .or_insert_with(|| {
                    let path = image_path(pid).to_lowercase();
                    let base = path.rsplit('\\').next().unwrap_or("").to_string();
                    base.strip_suffix(".exe").unwrap_or(&base).to_string()
                })
                .clone();
            if name != "steam" && name != "steamwebhelper" {
                return;
            }
            let mut r = Rect::default();
            unsafe { GetWindowRect(h, &mut r) };
            let (w, hh) = (r.r - r.l, r.b - r.t);
            let title = text(h, false);
            let verdict = super::judge(w, hh, &title, &p.names, p.big.contains(&h), p.kept.contains(&h));
            let word = match verdict {
                None => return,
                Some(super::Verdict::Hide) => {
                    let now = Instant::now();
                    let recent = p.hidden.get(&h).is_some_and(|t| now.duration_since(*t) < Duration::from_millis(500));
                    unsafe { ShowWindowAsync(h, 0) };
                    if recent {
                        return;
                    }
                    p.hidden.retain(|_, t| now.duration_since(*t) < Duration::from_secs(5));
                    p.hidden.insert(h, now);
                    "HID"
                }
                Some(super::Verdict::Keep) => {
                    p.kept.insert(h);
                    "KEEP"
                }
                Some(super::Verdict::Big) => {
                    p.big.insert(h);
                    "BIG"
                }
            };
            let line = format!("{word} {} {w}x{hh} [{}]", super::clean(&text(h, true)), super::clean(&title));
            if p.out.len() < 100 {
                p.out.push(line);
            }
        });
    }
    extern "system" fn on_show(_hook: isize, _ev: u32, h: HWND, obj: i32, _child: i32, _thr: u32, _time: u32) {
        if obj == 0 && h != 0 && popup_active() {
            handle(h);
        }
    }
    extern "system" fn on_enum(h: HWND, _l: isize) -> BOOL {
        handle(h);
        1
    }
    /// Windows reports every window being shown right away (EVENT_OBJECT_SHOW); callback in pump()
    pub fn popup_install() {
        unsafe { SetWinEventHook(0x8002, 0x8002, 0, on_show, 0, 0, 0) };
    }
    /// also look at all windows on every loop pass while armed
    pub fn popup_scan() {
        if popup_active() {
            unsafe { EnumWindows(on_enum, 0) };
        }
    }

    /// Minimize, bring to front or politely close the main windows (visible, without owner) of the processes; number of windows
    /// Returns (number of windows, processes with a window)
    pub fn windows(pids: &[u32], op: super::WinOp) -> (usize, Vec<u32>) {
        let pids: Vec<u32> = pids.iter().copied().filter(|p| !is_frozen(*p)).collect();   // frozen: no window commands
        let mut f = Find { pids, found: Vec::new() };
        unsafe { EnumWindows(collect, &mut f as *mut Find as isize) };
        for &h in &f.found {
            match op {
                super::WinOp::Restore => front(h),
                super::WinOp::Min => unsafe {
                    ShowWindow(h, SW_MINIMIZE);
                },
                super::WinOp::Close => unsafe {
                    PostMessageW(h, 0x0010, 0, 0); // WM_CLOSE, does not wait for the game
                },
            }
        }
        let mut owners: Vec<u32> = f.found.iter().map(|&h| window_pid(h).1).collect();
        owners.sort_unstable();
        owners.dedup();
        (f.found.len(), owners)
    }

    // ---- Answer Call of Duty's "safe mode" prompt automatically with "No" ----
    fn child_texts(h: HWND) -> String {
        extern "system" fn each(c: HWND, l: isize) -> BOOL {
            let s = unsafe { &mut *(l as *mut String) };
            if text(c, true).eq_ignore_ascii_case("Static") {
                s.push_str(&text(c, false));
                s.push(' ');
            }
            1
        }
        let mut s = String::new();
        unsafe { EnumChildWindows(h, each, &mut s as *mut String as isize) };
        s
    }
    extern "system" fn on_dialog(h: HWND, l: isize) -> BOOL {
        let found = unsafe { &mut *(l as *mut Vec<String>) };
        unsafe {
            if IsWindowVisible(h) == 0 || !text(h, true).eq_ignore_ascii_case("#32770") {
                return 1;
            }
            let no = GetDlgItem(h, 7); // IDNO
            if no == 0 {
                return 1;
            }
            let pid = window_pid(h).1;
            let name = image_path(pid).to_lowercase();
            if !name.ends_with("\\cod.exe") {
                return 1;
            }
            let body = child_texts(h);
            if !super::is_safe_mode_question(&body) {
                return 1;
            }
            PostMessageW(h, 0x0111, 7, no); // WM_COMMAND, IDNO, BN_CLICKED
            found.push(format!("[{}] {}", super::clean(&text(h, false)), super::clean(body.trim()).chars().take(80).collect::<String>()));
        }
        1
    }
    /// Find and answer visible prompts; reports for Iris
    pub fn answer_safe_mode() -> Vec<String> {
        let mut found = Vec::new();
        unsafe { EnumWindows(on_dialog, &mut found as *mut Vec<String> as isize) };
        found
    }

    pub fn own_pid() -> u32 {
        unsafe { GetCurrentProcessId() }
    }

    pub fn foreground() -> HWND {
        unsafe { GetForegroundWindow() }
    }

    /// XInputGetStateEx (ordinal 100 in xinput1_4.dll): like XInputGetState, but also returns the Guide button
    pub fn load_xinput() -> Option<GetStateEx> {
        let name: Vec<u16> = "xinput1_4.dll\0".encode_utf16().collect();
        unsafe {
            let m = LoadLibraryW(name.as_ptr());
            if m == 0 {
                return None;
            }
            let p = GetProcAddress(m, 100usize as *const u8);
            if p.is_null() {
                None
            } else {
                Some(std::mem::transmute::<*const c_void, GetStateEx>(p))
            }
        }
    }

    /// Is the Guide button pressed on one of the four controllers?
    pub fn guide_pressed(get: GetStateEx) -> bool {
        (0..4).any(|i| {
            let mut s = State::default();
            unsafe { get(i, &mut s) == 0 && (s.pad.buttons & 0x0400) != 0 }
        })
    }

    /// Currently frozen processes (maintained by main). Their windows get no window commands: a frozen
    /// thread answers no messages, attaching to its input thread or a ShowWindow would hang the helper.
    static FROZEN: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());
    pub fn note_frozen(list: &[u32]) {
        if let Ok(mut f) = FROZEN.lock() {
            f.clear();
            f.extend_from_slice(list);
        }
    }
    fn is_frozen(pid: u32) -> bool {
        FROZEN.lock().map(|f| f.contains(&pid)).unwrap_or(false)
    }
    fn window_pid(h: HWND) -> (u32, u32) {
        let mut pid = 0u32;
        let tid = unsafe { GetWindowThreadProcessId(h, &mut pid) };
        (tid, pid)
    }

    /// Bring a window to the front: an Alt tap lifts the foreground lock, plus attaching the input thread
    pub fn front(h: HWND) {
        unsafe {
            if h == 0 || IsWindow(h) == 0 || is_frozen(window_pid(h).1) {
                return;
            }
            keybd_event(VK_MENU, 0, 0, 0);
            keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, 0);
            let fg = GetForegroundWindow();
            let (ft, fpid) = window_pid(fg);
            let mt = GetCurrentThreadId();
            let attach = ft != 0 && ft != mt && !is_frozen(fpid);
            if attach {
                AttachThreadInput(mt, ft, 1);
            }
            if IsIconic(h) != 0 {
                ShowWindow(h, SW_RESTORE);
            }
            BringWindowToTop(h);
            SetForegroundWindow(h);
            SwitchToThisWindow(h, 1);
            if attach {
                AttachThreadInput(mt, ft, 0);
            }
        }
    }

    /// Freeze a process (on = true) or resume it; true = worked
    pub fn pause(pid: u32, on: bool) -> bool {
        unsafe {
            let h = OpenProcess(PROCESS_SUSPEND_RESUME, 0, pid);
            if h == 0 {
                return false;
            }
            let r = if on { NtSuspendProcess(h) } else { NtResumeProcess(h) };
            CloseHandle(h);
            r == 0
        }
    }
}

#[cfg(windows)]
fn main() {
    use std::io::{BufRead, Write};
    use std::sync::mpsc::{channel, TryRecvError};

    let env_num = |k: &str| std::env::var(k).ok().and_then(|v| v.trim().parse::<i64>().ok()).unwrap_or(0);
    let iris_hwnd = env_num("IRIS_HWND") as isize;
    let iris_pid = env_num("IRIS_PID") as u32;
    let own = win::own_pid();

    let out = |line: String| -> bool {
        let mut o = std::io::stdout().lock();
        writeln!(o, "{line}").and_then(|_| o.flush()).is_ok()
    };

    // read stdin in its own thread; None = stdin closed (Iris gone)
    let (tx, rx) = channel::<Option<String>>();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            match line {
                Ok(l) => {
                    if tx.send(Some(l)).is_err() {
                        return;
                    }
                }
                Err(_) => break,
            }
        }
        let _ = tx.send(None);
    });

    win::popup_install();
    let xinput = win::load_xinput();
    if xinput.is_none() {
        eprintln!("xinput1_4.dll (GetStateEx) not available: no Guide button");
    }

    let mut overlay_mode = false;
    let mut cursor = None; // where the pointer was before "cursor park"
    let mut frozen: Vec<u32> = Vec::new();
    let mut frozen_at = Instant::now();
    let mut guide = Guide::new(Instant::now());
    let mut fg: isize = 0;
    let mut dialog_at = Instant::now();

    let resume_all = |frozen: &mut Vec<u32>| {
        for p in frozen.drain(..) {
            win::pause(p, false);
        }
    };

    if !out(format!("ready {}", env!("CARGO_PKG_VERSION"))) {
        return;
    }

    loop {
        // commands from Iris
        loop {
            match rx.try_recv() {
                Ok(Some(line)) => match parse_cmd(&line) {
                    Some(Cmd::Front(h)) => win::front(h),
                    Some(Cmd::Mode(on)) => overlay_mode = on,
                    Some(Cmd::Suspend(pids)) => {
                        let mut refused = Vec::new();
                        for p in pids {
                            if may_freeze(p, own, iris_pid) && !frozen.contains(&p) {
                                if win::pause(p, true) {
                                    frozen.push(p);
                                } else {
                                    refused.push(p);
                                }
                            }
                        }
                        // e.g. protected by anti-cheat: such a game keeps reading the controller behind the menu
                        if !refused.is_empty() {
                            let names: Vec<String> = win::processes()
                                .into_iter()
                                .filter(|(pid, ..)| refused.contains(pid))
                                .map(|(pid, _, name, _)| format!("{} ({pid})", clean(&name)))
                                .collect();
                            out(format!("note could not pause: {}", if names.is_empty() { format!("{refused:?}") } else { names.join(", ") }));
                        }
                        frozen_at = Instant::now();
                        win::note_frozen(&frozen);
                    }
                    Some(Cmd::Resume) => {
                        resume_all(&mut frozen);
                        win::note_frozen(&frozen);
                    }
                    Some(Cmd::Unfreeze(pids)) => {
                        for p in pids {
                            if may_freeze(p, own, iris_pid) {
                                win::pause(p, false);
                            }
                        }
                    }
                    Some(Cmd::Quit) => {
                        resume_all(&mut frozen);
                        return;
                    }
                    Some(Cmd::Ps(id)) => {
                        let mut s = String::new();
                        let list = win::processes();
                        for (pid, ppid, name, path) in &list {
                            s.push_str(&format!("row {id}\t{pid}\t{ppid}\t{}\t{}\n", clean(name), clean(path)));
                        }
                        s.push_str(&format!("done {id} {}", list.len()));
                        if !out(s) {
                            resume_all(&mut frozen);
                            return;
                        }
                    }
                    Some(Cmd::Steam(id, app)) => {
                        out(format!("done {id} {}", win::steam_running(app) as u8));
                    }
                    Some(Cmd::Window(id, op, pids)) => {
                        let pids: Vec<u32> = pids.into_iter().filter(|p| may_freeze(*p, own, iris_pid)).collect();
                        let (n, owners) = win::windows(&pids, op);
                        let mut s: String = owners.iter().map(|p| format!("row {id}\t{p}\n")).collect();
                        s.push_str(&format!("done {id} {n}"));
                        out(s);
                    }
                    Some(Cmd::Popup(names)) => win::popup_arm(names),
                    Some(Cmd::Cursor(true)) => cursor = cursor.or_else(win::cursor_park),
                    Some(Cmd::Cursor(false)) => {
                        if let Some(c) = cursor.take() {
                            win::cursor_back(c);
                        }
                    }
                    None => eprintln!("unknown command: {}", line.chars().take(80).collect::<String>()),
                },
                Ok(None) | Err(TryRecvError::Disconnected) => {
                    resume_all(&mut frozen);
                    return;
                }
                Err(TryRecvError::Empty) => break,
            }
        }

        // never leave a game frozen for good
        if !frozen.is_empty() && frozen_at.elapsed() > MAX_FROZEN {
            resume_all(&mut frozen);
            win::note_frozen(&frozen);
        }

        // Guide button
        if let Some(get) = xinput {
            let auto_front = |overlay_mode: bool| {
                if !overlay_mode {
                    win::front(iris_hwnd);
                }
            };
            let sent = match guide.step(win::guide_pressed(get), Instant::now()) {
                Some(Ev::Press) => {
                    fg = win::foreground(); // that is where it goes back after the menu (usually the game)
                    true
                }
                Some(Ev::Long) => {
                    auto_front(overlay_mode);
                    out(format!("guidelong {fg}"))
                }
                Some(Ev::LongUp) => {
                    // Game Bar or Steam Input often grab the focus only on release: to the front again
                    std::thread::sleep(Duration::from_millis(150));
                    auto_front(overlay_mode);
                    out("guidelongup".to_string())
                }
                Some(Ev::Short) => {
                    auto_front(overlay_mode); // take the focus right away, even before Iris reacts
                    out(format!("guide {fg}"))
                }
                None => true,
            };
            if !sent {
                resume_all(&mut frozen); // stdout closed: Iris is gone
                return;
            }
        }

        // Popup guard
        win::popup_scan();
        for l in win::popup_take() {
            out(format!("popup {l}"));
        }

        // Call of Duty: answer "Start in safe mode?" (after an unclean exit) with "No", every ~0.5 s
        if dialog_at.elapsed() >= Duration::from_millis(500) {
            dialog_at = Instant::now();
            for l in win::answer_safe_mode() {
                out(format!("note answered No: {l}"));
            }
        }

        win::pump(40);
    }
}

#[cfg(not(windows))]
fn main() {
    eprintln!("iris-helper is only built for Windows");
    std::process::exit(1);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guide_short_press() {
        let t = Instant::now();
        let mut g = Guide::new(t);
        assert_eq!(g.step(false, t), None);
        assert_eq!(g.step(true, t), Some(Ev::Press));
        assert_eq!(g.step(true, t + Duration::from_millis(200)), None);
        assert_eq!(g.step(false, t + Duration::from_millis(240)), Some(Ev::Short));
        assert_eq!(g.step(false, t + Duration::from_millis(280)), None);
    }

    #[test]
    fn guide_long_press_fires_once_then_up() {
        let t = Instant::now();
        let mut g = Guide::new(t);
        g.step(true, t);
        assert_eq!(g.step(true, t + Duration::from_millis(499)), None);
        assert_eq!(g.step(true, t + Duration::from_millis(500)), Some(Ev::Long));
        assert_eq!(g.step(true, t + Duration::from_millis(900)), None);
        assert_eq!(g.step(false, t + Duration::from_millis(940)), Some(Ev::LongUp));
        // the next press starts fresh
        assert_eq!(g.step(true, t + Duration::from_millis(2000)), Some(Ev::Press));
        assert_eq!(g.step(false, t + Duration::from_millis(2100)), Some(Ev::Short));
    }

    #[test]
    fn commands() {
        assert_eq!(parse_cmd("front 12345"), Some(Cmd::Front(12345)));
        assert_eq!(parse_cmd("front 0"), None);
        assert_eq!(parse_cmd("front abc"), None);
        assert_eq!(parse_cmd("mode 1"), Some(Cmd::Mode(true)));
        assert_eq!(parse_cmd("mode 0\r"), Some(Cmd::Mode(false)));
        assert_eq!(parse_cmd("mode x"), None);
        assert_eq!(parse_cmd("suspend 12, 34,x,-5"), Some(Cmd::Suspend(vec![12, 34])));
        assert_eq!(parse_cmd("resume"), Some(Cmd::Resume));
        assert_eq!(parse_cmd("unfreeze 7"), Some(Cmd::Unfreeze(vec![7])));
        assert_eq!(parse_cmd("quit"), Some(Cmd::Quit));
        assert_eq!(parse_cmd("rm -rf /"), None);
        assert_eq!(parse_cmd("ps 3"), Some(Cmd::Ps(3)));
        assert_eq!(parse_cmd("ps"), None);
        assert_eq!(parse_cmd("steam 4 1245620"), Some(Cmd::Steam(4, 1245620)));
        assert_eq!(parse_cmd("steam 4 12345678901"), None);
        assert_eq!(parse_cmd("steam 4 ..\\x"), None);
        assert_eq!(parse_cmd("window 5 min 10,20"), Some(Cmd::Window(5, WinOp::Min, vec![10, 20])));
        assert_eq!(parse_cmd("window 5 restore 10"), Some(Cmd::Window(5, WinOp::Restore, vec![10])));
        assert_eq!(parse_cmd("window 5 close 10"), Some(Cmd::Window(5, WinOp::Close, vec![10])));
        assert!(is_safe_mode_question("Es scheint, dass du Call of Duty® beim letzten Mal nicht ordnungsgemäß beendet hast. Möchtest du das Spiel im abgesicherten Modus starten?"));
        assert!(is_safe_mode_question("Run in Safe Mode?"));
        assert!(!is_safe_mode_question("Möchtest du das Spiel beenden?"));
        assert_eq!(parse_cmd("window 5 kill 10"), None);
    }

    #[test]
    fn popup_command() {
        assert_eq!(parse_cmd("popup"), Some(Cmd::Popup(vec![])));
        assert_eq!(parse_cmd("cursor park"), Some(Cmd::Cursor(true)));
        assert_eq!(parse_cmd("cursor back"), Some(Cmd::Cursor(false)));
        assert_eq!(parse_cmd("cursor 1 1"), None);
        assert_eq!(parse_cmd("popup Arknights: Endfield\t\tEndfield"), Some(Cmd::Popup(vec!["Arknights: Endfield".into(), "Endfield".into()])));
        assert_eq!(parse_cmd("popup a\tb\tc\td\te\tf\tg").map(|c| matches!(c, Cmd::Popup(v) if v.len() == 5)), Some(true));
    }

    #[test]
    fn popup_hides_small_keeps_game_dialogs() {
        let names = vec!["Arknights: Endfield".to_string(), "x".to_string()];
        assert_eq!(judge(400, 200, "Steam", &names, false, false), Some(Verdict::Hide));
        assert_eq!(judge(400, 200, "Arknights Endfield – Launch options", &names, false, false), Some(Verdict::Keep));
        assert_eq!(judge(400, 200, "x", &names, false, false), Some(Verdict::Hide), "too short names do not count");
        assert_eq!(judge(400, 200, "Arknights Endfield", &names, false, true), None, "already reported");
        assert_eq!(judge(1280, 800, "Steam", &names, false, false), Some(Verdict::Big));
        assert_eq!(judge(1280, 800, "Steam", &names, true, false), None);
        assert_eq!(judge(0, 0, "", &names, false, false), None);
        assert!(is_game_window("ÄRKNIGHTS—Endfield!", &["ärknights endfield".to_string()]));
    }

    #[test]
    fn answer_lines_stay_one_line() {
        assert_eq!(clean("a\tb\nc"), "a b c");
        assert_eq!(clean("C:\\Games\\Ä.exe"), "C:\\Games\\Ä.exe");
    }

    #[test]
    fn never_freeze_system_self_or_iris() {
        assert!(!may_freeze(0, 100, 200));
        assert!(!may_freeze(4, 100, 200));
        assert!(!may_freeze(100, 100, 200));
        assert!(!may_freeze(200, 100, 200));
        assert!(may_freeze(300, 100, 200));
    }
}
