//! iris-elevate: carries out exactly one job of Iris with admin rights (Windows).
//!
//! Iris starts the exe without rights; it checks the job, gets admin rights via UAC (restarts itself with
//! "runas"), checks the job there once more and carries it out. Exit code = result of the job.
//! The PowerShell scripts for setup and uninstall are embedded at build time (helper/ps/*.ps1) and go via
//! stdin to PowerShell: nothing is run from the data folder (which every program of the user can write to).
//!
//! Usage: iris-elevate <job> <arg> ...   (every argument hex-encoded UTF-8, "-" = empty; this way there are no
//! quoting problems, and the restart with admin rights gets exactly the same arguments)
//!   setup     <file> <folder> <setup arguments> <pipe> <log> <game folder for firewall> <flags>
//!             pipe: name of Iris' named pipe (iris-setup-<hex>) for progress and cancel, empty = none
//!             flags: hide,mute,finish (comma list, may be empty)
//!   uninstall <game folder> <uninstaller (unins000.exe in the game folder) or empty>
//!   kill      <pid,pid,...>
//!   layers    <program.exe> <data or empty>   set HKLM ...\AppCompatFlags\Layers or delete the value
//!
//! Tests: with IRIS_ELEVATE_NO_UAC=1 the job runs without UAC with the rights of the caller (no rights gained).
//!
//! Exit codes: those of the job; 1223 = UAC declined, 9997 = job refused (invalid/dangerous),
//! 9998 = error in the helper script, 9999 = could not start.

const SETUP_PS: &str = include_str!("../../ps/setup.ps1");
const UNINSTALL_PS: &str = include_str!("../../ps/uninstall.ps1");

const REFUSED: i32 = 9997;
const LAUNCH_FAILED: i32 = 9999;

#[derive(Debug, PartialEq, Eq)]
enum Job {
    Setup {
        file: String,
        cwd: String,
        args: String,
        pipe: String,
        log: String,
        firewall: String,
        hide: bool,
        mute: bool,
        finish: bool,
    },
    Uninstall {
        dir: String,
        uninstaller: String,
    },
    Kill(Vec<u32>),
    Layers {
        exe: String,
        data: String,
    },
}

/// "-" = empty, otherwise hex (UTF-8)
fn unhex(s: &str) -> Option<String> {
    if s == "-" {
        return Some(String::new());
    }
    if s.is_empty() || s.len() % 2 != 0 || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let bytes: Option<Vec<u8>> = (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok()).collect();
    let text = String::from_utf8(bytes?).ok()?;
    if text.contains('\0') {
        return None;
    }
    Some(text)
}

/// Absolute path with drive ("C:\a\b") → parts in lower case, without drive; None for UNC, "\\?\", ".", ".."
fn parts(p: &str) -> Option<Vec<String>> {
    let b = p.as_bytes();
    if b.len() < 3 || !b[0].is_ascii_alphabetic() || b[1] != b':' || (b[2] != b'\\' && b[2] != b'/') {
        return None;
    }
    let mut out = Vec::new();
    for c in p[3..].split(['\\', '/']) {
        if c.is_empty() {
            continue;
        }
        if c == "." || c == ".." || c.contains(':') {
            return None;
        }
        out.push(c.to_lowercase());
    }
    Some(out)
}

fn drive(p: &str) -> char {
    p.chars().next().unwrap_or(' ').to_ascii_lowercase()
}

/// Folder in which Iris may install or delete games with admin rights: not the drive itself, nothing in the
/// Windows folder, not Program Files / ProgramData / Users themselves and no user profile root.
/// windir: Windows folder (from %SystemRoot%), in case it is not C:\Windows.
fn safe_dir(p: &str, windir: &str) -> bool {
    let Some(c) = parts(p) else { return false };
    if c.is_empty() {
        return false;
    }
    if c[0] == "windows" {
        return false;
    }
    if let Some(w) = parts(windir) {
        if !w.is_empty() && drive(windir) == drive(p) && c.len() >= w.len() && c[..w.len()] == w[..] {
            return false;
        }
    }
    let top = ["program files", "program files (x86)", "programdata", "users", "$recycle.bin", "system volume information"];
    if c.len() == 1 && top.contains(&c[0].as_str()) {
        return false;
    }
    if c[0] == "users" && c.len() == 2 {
        return false; // profile root (C:\Users\Name)
    }
    if c[0] == "$recycle.bin" || c[0] == "system volume information" {
        return false;
    }
    true
}

fn is_exe(p: &str) -> bool {
    parts(p).is_some_and(|c| c.last().is_some_and(|n| n.ends_with(".exe") && n.len() > 4))
}

fn is_abs(p: &str) -> bool {
    parts(p).is_some_and(|c| !c.is_empty())
}

/// Uninstaller: unins<digits>.exe directly in the game folder
fn is_uninstaller(p: &str, dir: &str) -> bool {
    let (Some(f), Some(d)) = (parts(p), parts(dir)) else { return false };
    if drive(p) != drive(dir) || f.len() != d.len() + 1 || f[..d.len()] != d[..] {
        return false;
    }
    let name = &f[d.len()];
    name.strip_prefix("unins")
        .and_then(|r| r.strip_suffix(".exe"))
        .is_some_and(|n| n.chars().all(|c| c.is_ascii_digit()))
}

/// Name of the named pipe Iris opens for a setup: "iris-setup-" and 16 to 64 hex characters (lower case)
fn is_pipe_name(p: &str) -> bool {
    p.strip_prefix("iris-setup-")
        .is_some_and(|h| (16..=64).contains(&h.len()) && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

/// Data of a Layers entry: only keywords like "~ HIGHDPIAWARE"
fn is_layers_data(d: &str) -> bool {
    d.len() <= 200 && d.chars().all(|c| c.is_ascii_alphanumeric() || c == ' ' || c == '~' || c == '_')
}

fn parse_job(args: &[String], windir: &str) -> Result<Job, String> {
    let (op, rest) = args.split_first().ok_or("no task")?;
    let v: Vec<String> = rest.iter().map(|a| unhex(a).ok_or("bad argument encoding")).collect::<Result<_, _>>()?;
    let n = |k: usize| if v.len() == k { Ok(()) } else { Err(format!("{op}: expected {k} arguments, got {}", v.len())) };
    match op.as_str() {
        "setup" => {
            n(7)?;
            let (file, cwd, sargs, pipe, log, firewall, flags) = (&v[0], &v[1], &v[2], &v[3], &v[4], &v[5], &v[6]);
            if !is_exe(file) {
                return Err("setup: not an .exe".into());
            }
            if !is_abs(cwd) || (!log.is_empty() && !is_abs(log)) {
                return Err("setup: paths must be absolute".into());
            }
            if !pipe.is_empty() && !is_pipe_name(pipe) {
                return Err("setup: bad pipe name".into());
            }
            if !firewall.is_empty() && !safe_dir(firewall, windir) {
                return Err("setup: game folder not allowed".into());
            }
            let fl: Vec<&str> = flags.split(',').filter(|f| !f.is_empty()).collect();
            if fl.iter().any(|f| !["hide", "mute", "finish"].contains(f)) {
                return Err("setup: unknown flag".into());
            }
            Ok(Job::Setup {
                file: file.clone(),
                cwd: cwd.clone(),
                args: sargs.clone(),
                pipe: pipe.clone(),
                log: log.clone(),
                firewall: firewall.clone(),
                hide: fl.contains(&"hide"),
                mute: fl.contains(&"mute"),
                finish: fl.contains(&"finish"),
            })
        }
        "uninstall" => {
            n(2)?;
            if !safe_dir(&v[0], windir) {
                return Err("uninstall: folder not allowed".into());
            }
            if !v[1].is_empty() && !is_uninstaller(&v[1], &v[0]) {
                return Err("uninstall: uninstaller must be unins*.exe in the game folder".into());
            }
            Ok(Job::Uninstall { dir: v[0].clone(), uninstaller: v[1].clone() })
        }
        "kill" => {
            n(1)?;
            let pids: Vec<u32> = v[0].split(',').map(|p| p.trim().parse::<u32>().map_err(|_| "kill: bad pid")).collect::<Result<_, _>>()?;
            if pids.is_empty() || pids.len() > 64 || pids.iter().any(|p| *p <= 4) {
                return Err("kill: pids not allowed".into());
            }
            Ok(Job::Kill(pids))
        }
        "layers" => {
            n(2)?;
            if !is_exe(&v[0]) || !is_layers_data(&v[1]) {
                return Err("layers: not allowed".into());
            }
            Ok(Job::Layers { exe: v[0].clone(), data: v[1].clone() })
        }
        _ => Err("unknown task".into()),
    }
}

fn json_str(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 2);
    o.push('"');
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

/// Job as JSON for the embedded script (same fields as the former job.json)
fn job_json(job: &Job) -> String {
    match job {
        Job::Setup { file, cwd, args, pipe, log, firewall, hide, mute, finish } => format!(
            "{{\"file\":{},\"cwd\":{},\"args\":{},\"pipe\":{},\"hide\":{hide},\"mute\":{mute},\"log\":{},\"finish\":{finish},\"firewall\":{}}}",
            json_str(file), json_str(cwd), json_str(args), json_str(pipe), json_str(log), json_str(firewall)
        ),
        Job::Uninstall { dir, uninstaller } => format!("{{\"dir\":{},\"uninstaller\":{}}}", json_str(dir), json_str(uninstaller)),
        _ => String::new(),
    }
}

#[cfg(windows)]
mod win {
    #![allow(non_snake_case)]
    use std::ffi::c_void;
    type HANDLE = isize;
    type BOOL = i32;

    #[repr(C)]
    struct ShellExecuteInfo {
        size: u32,
        mask: u32,
        hwnd: isize,
        verb: *const u16,
        file: *const u16,
        params: *const u16,
        dir: *const u16,
        show: i32,
        inst: isize,
        idlist: *mut c_void,
        class: *const u16,
        hkey: isize,
        hotkey: u32,
        icon: isize,
        process: HANDLE,
    }
    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteExW(i: *mut ShellExecuteInfo) -> BOOL;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentProcess() -> HANDLE;
        fn GetLastError() -> u32;
        fn WaitForSingleObject(h: HANDLE, ms: u32) -> u32;
        fn GetExitCodeProcess(h: HANDLE, code: *mut u32) -> BOOL;
        fn CloseHandle(h: HANDLE) -> BOOL;
        fn OpenProcess(access: u32, inherit: BOOL, pid: u32) -> HANDLE;
        fn TerminateProcess(h: HANDLE, code: u32) -> BOOL;
    }
    #[link(name = "advapi32")]
    extern "system" {
        fn OpenProcessToken(p: HANDLE, access: u32, tok: *mut HANDLE) -> BOOL;
        fn GetTokenInformation(t: HANDLE, class: u32, info: *mut c_void, len: u32, ret: *mut u32) -> BOOL;
        fn RegSetKeyValueW(key: isize, sub: *const u16, name: *const u16, ty: u32, data: *const c_void, len: u32) -> i32;
        fn RegDeleteKeyValueW(key: isize, sub: *const u16, name: *const u16) -> i32;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn is_elevated() -> bool {
        unsafe {
            let mut t: HANDLE = 0;
            if OpenProcessToken(GetCurrentProcess(), 0x0008, &mut t) == 0 {
                return false;
            }
            let mut e: u32 = 0;
            let mut len = 0u32;
            let ok = GetTokenInformation(t, 20, &mut e as *mut u32 as *mut c_void, 4, &mut len) != 0; // TokenElevation
            CloseHandle(t);
            ok && e != 0
        }
    }

    /// Start itself with admin rights (UAC) and wait for the end; 1223 = declined
    pub fn relaunch_elevated(params: &str) -> i32 {
        let exe = match std::env::current_exe() {
            Ok(p) => p,
            Err(_) => return super::LAUNCH_FAILED,
        };
        let (verb, file, par) = (wide("runas"), wide(&exe.to_string_lossy()), wide(params));
        let mut i: ShellExecuteInfo = unsafe { std::mem::zeroed() };
        i.size = std::mem::size_of::<ShellExecuteInfo>() as u32;
        i.mask = 0x40 | 0x100 | 0x400; // NOCLOSEPROCESS | NOASYNC | FLAG_NO_UI
        i.verb = verb.as_ptr();
        i.file = file.as_ptr();
        i.params = par.as_ptr();
        i.show = 0; // SW_HIDE
        unsafe {
            if ShellExecuteExW(&mut i) == 0 {
                let e = GetLastError();
                return if e == 1223 { 1223 } else { super::LAUNCH_FAILED };
            }
            if i.process == 0 {
                return super::LAUNCH_FAILED;
            }
            WaitForSingleObject(i.process, 0xFFFF_FFFF);
            let mut code = 0u32;
            GetExitCodeProcess(i.process, &mut code);
            CloseHandle(i.process);
            code as i32
        }
    }

    /// End processes; 0 = all ended (or already gone), 1 = at least one not
    pub fn kill(pids: &[u32]) -> i32 {
        let mut failed = false;
        for &p in pids {
            unsafe {
                let h = OpenProcess(0x0001, 0, p); // PROCESS_TERMINATE
                if h == 0 {
                    continue; // already gone or protected
                }
                if TerminateProcess(h, 1) == 0 {
                    failed = true;
                }
                CloseHandle(h);
            }
        }
        failed as i32
    }

    /// HKLM ...\AppCompatFlags\Layers: set the value or (data empty) delete it; 0 = worked
    pub fn layers(exe: &str, data: &str) -> i32 {
        const HKLM: isize = 0x8000_0002u32 as i32 as isize;
        let sub = wide("Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers");
        let name = wide(exe);
        unsafe {
            if data.is_empty() {
                let r = RegDeleteKeyValueW(HKLM, sub.as_ptr(), name.as_ptr());
                if r == 0 || r == 2 { 0 } else { r }
            } else {
                let d = wide(data);
                RegSetKeyValueW(HKLM, sub.as_ptr(), name.as_ptr(), 1, d.as_ptr() as *const c_void, (d.len() * 2) as u32)
            }
        }
    }

    /// Embedded script via stdin to PowerShell, job in IRIS_JOB_JSON; exit code of the script
    pub fn run_ps(script: &str, job: &str) -> i32 {
        use std::io::Write;
        use std::os::windows::process::CommandExt;
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let ps = format!("{root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
        let child = std::process::Command::new(ps)
            .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-Command",
                "$s = [Console]::In.ReadToEnd(); & ([scriptblock]::Create($s)); exit $LASTEXITCODE"])
            .env("IRIS_JOB_JSON", job)
            .stdin(std::process::Stdio::piped())
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
            .spawn();
        let mut child = match child {
            Ok(c) => c,
            Err(_) => return super::LAUNCH_FAILED,
        };
        if let Some(mut si) = child.stdin.take() {
            let _ = si.write_all(script.as_bytes());
        }
        match child.wait() {
            Ok(s) => s.code().unwrap_or(super::LAUNCH_FAILED),
            Err(_) => super::LAUNCH_FAILED,
        }
    }
}

#[cfg(windows)]
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let windir = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    let job = match parse_job(&args, &windir) {
        Ok(j) => j,
        Err(e) => {
            eprintln!("iris-elevate refused: {e}");
            std::process::exit(REFUSED);
        }
    };
    // IRIS_ELEVATE_NO_UAC (only for tests): run with the rights of the caller. Grants no rights, only removes the elevation.
    if !win::is_elevated() && std::env::var_os("IRIS_ELEVATE_NO_UAC").is_none() {
        // arguments are only hex, "-" and the job word: safe to pass on without quotes
        std::process::exit(win::relaunch_elevated(&args.join(" ")));
    }
    let code = match &job {
        Job::Setup { .. } => win::run_ps(SETUP_PS, &job_json(&job)),
        Job::Uninstall { .. } => win::run_ps(UNINSTALL_PS, &job_json(&job)),
        Job::Kill(pids) => win::kill(pids),
        Job::Layers { exe, data } => win::layers(exe, data),
    };
    std::process::exit(code);
}

#[cfg(not(windows))]
fn main() {
    eprintln!("iris-elevate is only built for Windows");
    std::process::exit(LAUNCH_FAILED);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(s: &str) -> String {
        if s.is_empty() {
            "-".into()
        } else {
            s.bytes().map(|b| format!("{b:02x}")).collect()
        }
    }
    fn job(op: &str, a: &[&str]) -> Result<Job, String> {
        let mut v = vec![op.to_string()];
        v.extend(a.iter().map(|s| hex(s)));
        parse_job(&v, "C:\\Windows")
    }

    #[test]
    fn hex_arguments() {
        assert_eq!(unhex("-"), Some(String::new()));
        assert_eq!(unhex("433a5cc3a4"), Some("C:\\ä".into()));
        assert_eq!(unhex("4"), None);
        assert_eq!(unhex("zz"), None);
        assert_eq!(unhex("00"), None);
        assert_eq!(unhex(""), None);
    }

    #[test]
    fn game_folders() {
        let w = "C:\\Windows";
        assert!(safe_dir("C:\\Games\\Elden Ring", w));
        assert!(safe_dir("D:\\Games2", w));
        assert!(safe_dir("C:\\Program Files\\Game", w));
        assert!(safe_dir("C:\\Users\\Name\\Games\\X", w));
        for bad in ["C:\\", "C:", "C:\\Windows", "c:\\windows\\system32", "C:\\Program Files", "C:\\Program Files (x86)\\",
            "C:\\ProgramData", "C:\\Users", "C:\\Users\\Name", "C:\\Games\\..\\Windows", "\\\\server\\share\\x",
            "\\\\?\\C:\\Games\\X", "Games\\X", "C:\\$Recycle.Bin\\x", "C:\\Games\\a:b"] {
            assert!(!safe_dir(bad, w), "{bad}");
        }
        assert!(!safe_dir("D:\\Win\\x", "D:\\Win"), "other Windows folder");
        assert!(safe_dir("C:\\Win\\x", "D:\\Win"));
    }

    #[test]
    fn setup_job() {
        let pipe = "iris-setup-0123456789abcdef0123456789abcdef";
        let ok = job("setup", &["C:\\DL\\Game\\setup.exe", "C:\\DL\\Game", "/SILENT /DIR=\"C:\\Games\\G\"", pipe,
            "", "C:\\Games\\G", "hide,mute,finish"]).unwrap();
        let j = job_json(&ok);
        assert!(j.contains("\"args\":\"/SILENT /DIR=\\\"C:\\\\Games\\\\G\\\"\""), "{j}");
        assert!(j.contains("\"hide\":true,\"mute\":true,\"log\":\"\",\"finish\":true,\"firewall\":\"C:\\\\Games\\\\G\""), "{j}");
        assert!(j.contains("\"pipe\":\"iris-setup-0123456789abcdef0123456789abcdef\""), "{j}");
        assert!(job("setup", &["C:\\DL\\setup.exe", "C:\\DL", "", "", "", "", ""]).is_ok(), "without pipe");
        assert!(job("setup", &["C:\\DL\\setup.bat", "C:\\DL", "", pipe, "", "", ""]).is_err(), "only .exe");
        assert!(job("setup", &["C:\\DL\\setup.exe", "C:\\DL", "", pipe, "", "C:\\Windows\\x", ""]).is_err(), "firewall folder");
        assert!(job("setup", &["C:\\DL\\setup.exe", "C:\\DL", "", pipe, "", "", "evil"]).is_err(), "Flag");
        for bad in ["\\\\.\\pipe\\iris-setup-0123456789abcdef", "iris-setup-0123", "iris-setup-0123456789ABCDEF", "other-0123456789abcdef",
            "iris-setup-0123456789abcdef\\..\\x", "C:\\A\\status.json"] {
            assert!(job("setup", &["C:\\DL\\setup.exe", "C:\\DL", "", bad, "", "", ""]).is_err(), "pipe name {bad}");
        }
        assert!(job("setup", &["C:\\DL\\setup.exe"]).is_err(), "count");
    }

    #[test]
    fn uninstall_job() {
        assert!(job("uninstall", &["C:\\Games\\G", "C:\\Games\\G\\unins000.exe"]).is_ok());
        assert!(job("uninstall", &["C:\\Games\\G", ""]).is_ok());
        assert!(job("uninstall", &["C:\\Games\\G", "C:\\Games\\G\\sub\\unins000.exe"]).is_err());
        assert!(job("uninstall", &["C:\\Games\\G", "C:\\Games\\G\\evil.exe"]).is_err());
        assert!(job("uninstall", &["C:\\Games\\G", "D:\\Games\\G\\unins000.exe"]).is_err());
        assert!(job("uninstall", &["C:\\Users\\Name", ""]).is_err());
        assert!(job("uninstall", &["C:\\", ""]).is_err());
    }

    #[test]
    fn kill_and_layers_jobs() {
        assert_eq!(job("kill", &["123,456"]), Ok(Job::Kill(vec![123, 456])));
        assert!(job("kill", &["4"]).is_err());
        assert!(job("kill", &["12;calc"]).is_err());
        assert!(job("layers", &["C:\\Games\\G\\g.exe", "~ HIGHDPIAWARE"]).is_ok());
        assert!(job("layers", &["C:\\Games\\G\\g.exe", ""]).is_ok());
        assert!(job("layers", &["C:\\Games\\G\\g.exe", "x\" & calc"]).is_err());
        assert!(job("layers", &["C:\\Games\\G\\g.txt", ""]).is_err());
        assert!(job("rm", &[]).is_err());
        assert!(parse_job(&[], "C:\\Windows").is_err());
    }

    #[test]
    fn json_escapes() {
        assert_eq!(json_str("a\"b\\c\n"), "\"a\\\"b\\\\c\\u000a\"");
    }

    #[test]
    fn scripts_are_embedded_and_read_the_job_from_env() {
        assert!(SETUP_PS.contains("IRIS_JOB_JSON") && UNINSTALL_PS.contains("IRIS_JOB_JSON"));
    }
}
