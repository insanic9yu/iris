# Job: from iris-elevate.exe in $env:IRIS_JOB_JSON (the script itself comes from the exe, via stdin).
# Progress and cancel go through the named pipe Iris opened ($j.pipe): status as one JSON line per
# message, Iris sends "cancel". If Iris is no longer running, the install still finishes.
$ErrorActionPreference = 'Stop'
$j = $null
# Connection to Iris. A hashtable instead of single variables: iris-elevate runs the script as a scriptblock, where
# the scope "script" would hit a different scope in functions; the hashtable is the same object in all scopes.
$IrisPipe = @{ w = $null; r = $null; read = $null }   # not $P: names are case-insensitive, $p is the setup process
function Write-Status($o) {
  if (-not $IrisPipe.w) { return }
  try { $IrisPipe.w.WriteLine(($o | ConvertTo-Json -Compress)) } catch { $IrisPipe.w = $null }
}
function Open-Pipe($name) {
  if (-not $name) { return }
  try {
    $c = New-Object System.IO.Pipes.NamedPipeClientStream('.', $name, [System.IO.Pipes.PipeDirection]::InOut, [System.IO.Pipes.PipeOptions]::Asynchronous)
    $c.Connect(5000)
    $w = New-Object System.IO.StreamWriter($c, (New-Object System.Text.UTF8Encoding $false))
    $w.AutoFlush = $true
    $IrisPipe.w = $w
    $IrisPipe.r = New-Object System.IO.StreamReader($c)
    $IrisPipe.read = $IrisPipe.r.ReadLineAsync()
  } catch { $IrisPipe.w = $null; $IrisPipe.read = $null }
}
# Has Iris sent "cancel"? (reads without waiting; if the connection ends, it is no longer asked)
function Test-Cancel {
  if (-not $IrisPipe.read -or -not $IrisPipe.read.IsCompleted) { return $false }
  $line = $null
  try { $line = $IrisPipe.read.Result } catch {}
  if ($line -eq 'cancel') { return $true }
  if ($null -eq $line) { $IrisPipe.read = $null; return $false }
  try { $IrisPipe.read = $IrisPipe.r.ReadLineAsync() } catch { $IrisPipe.read = $null }
  return $false
}
# Firewall rules for the programs in the game folder: allow private, block public (a fixed ID per program,
# a new install replaces the old rules). Returns the number of programs.
function Add-Firewall($dir) {
  $n = 0
  if (-not $dir -or -not [System.IO.Directory]::Exists($dir)) { return 0 }
  $files = @(Get-ChildItem -LiteralPath $dir -Recurse -Filter '*.exe' -File -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch '(?i)\\(_?redist|_commonredist|directx|vcredist)\\' -and $_.Name -notmatch '(?i)^(unins\d*|quicksfv|dxwebsetup|dxsetup|vc_?redist.*)\.exe$' } |
    Select-Object -First 40)
  $sha = [System.Security.Cryptography.SHA1]::Create()
  foreach ($f in $files) {
    try {
      $h = [System.BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($f.FullName.ToLowerInvariant()))).Replace('-', '').Substring(0, 16)
      $disp = 'Iris - ' + $f.BaseName
      Remove-NetFirewallRule -Name ('Iris-' + $h + '-allow'), ('Iris-' + $h + '-block') -ErrorAction SilentlyContinue
      New-NetFirewallRule -Name ('Iris-' + $h + '-allow') -DisplayName $disp -Group 'Iris' -Direction Inbound -Program $f.FullName -Action Allow -Profile Private, Domain | Out-Null
      New-NetFirewallRule -Name ('Iris-' + $h + '-block') -DisplayName $disp -Group 'Iris' -Direction Inbound -Program $f.FullName -Action Block -Profile Public | Out-Null
      $n++
    } catch {}
  }
  return $n
}
# Remove "Run as administrator" (RUNASADMIN) for all programs in the game folder (HKCU and HKLM), other
# compatibility settings stay. Returns the number of changed entries.
function Remove-RunAsAdmin($dir) {
  $n = 0
  if (-not $dir) { return 0 }
  $prefix = $dir.TrimEnd('\') + '\'
  foreach ($hive in @([Microsoft.Win32.Registry]::CurrentUser, [Microsoft.Win32.Registry]::LocalMachine)) {
    $k = $null
    try {
      $k = $hive.OpenSubKey('Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Layers', $true)
      if ($k) {
        foreach ($name in $k.GetValueNames()) {
          if (-not $name.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) { continue }
          $v = [string]$k.GetValue($name)
          $parts = @($v -split '\s+' | Where-Object { $_ -and $_ -ne 'RUNASADMIN' })
          if ($parts.Count -eq ($v -split '\s+' | Where-Object { $_ }).Count) { continue }
          if ($parts.Count -eq 0 -or ($parts.Count -eq 1 -and $parts[0] -eq '~')) { $k.DeleteValue($name) } else { $k.SetValue($name, ($parts -join ' ')) }
          $n++
        }
      }
    } catch {} finally { if ($k) { $k.Close() } }
  }
  return $n
}
try {
  $j = $env:IRIS_JOB_JSON | ConvertFrom-Json
  Open-Pipe $j.pipe
  $helper = $true
  try {
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class IrisMMDeviceEnumerator { }

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IIrisMMDeviceEnumerator {
  [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
  [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IIrisMMDevice endpoint);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IIrisMMDevice {
  [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
}

[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IIrisAudioSessionManager2 {
  [PreserveSig] int GetAudioSessionControl(IntPtr groupingParam, int flags, out IntPtr ctl);
  [PreserveSig] int GetSimpleAudioVolume(IntPtr groupingParam, int flags, out IntPtr vol);
  [PreserveSig] int GetSessionEnumerator(out IIrisAudioSessionEnumerator e);
}

[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IIrisAudioSessionEnumerator {
  [PreserveSig] int GetCount(out int count);
  [PreserveSig] int GetSession(int index, out IIrisAudioSessionControl2 session);
}

[ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IIrisAudioSessionControl2 {
  [PreserveSig] int GetState(out int state);
  [PreserveSig] int GetDisplayName(out IntPtr name);
  [PreserveSig] int SetDisplayName(IntPtr name, ref Guid ctx);
  [PreserveSig] int GetIconPath(out IntPtr path);
  [PreserveSig] int SetIconPath(IntPtr path, ref Guid ctx);
  [PreserveSig] int GetGroupingParam(out Guid g);
  [PreserveSig] int SetGroupingParam(ref Guid g, ref Guid ctx);
  [PreserveSig] int RegisterAudioSessionNotification(IntPtr n);
  [PreserveSig] int UnregisterAudioSessionNotification(IntPtr n);
  [PreserveSig] int GetSessionIdentifier(out IntPtr id);
  [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr id);
  [PreserveSig] int GetProcessId(out uint pid);
  [PreserveSig] int IsSystemSoundsSession();
  [PreserveSig] int SetDuckingPreference([MarshalAs(UnmanagedType.Bool)] bool optOut);
}

[ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IIrisSimpleAudioVolume {
  [PreserveSig] int SetMasterVolume(float level, ref Guid ctx);
  [PreserveSig] int GetMasterVolume(out float level);
  [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
  [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}

public static class IrisSetup {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct PROCESSENTRY32W {
    public uint dwSize; public uint cntUsage; public uint th32ProcessID; public IntPtr th32DefaultHeapID;
    public uint th32ModuleID; public uint cntThreads; public uint th32ParentProcessID; public int pcPriClassBase; public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
  }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snap, ref PROCESSENTRY32W e);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snap, ref PROCESSENTRY32W e);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);

  static Dictionary<uint, string> names = new Dictionary<uint, string>();

  // process and all its subprocesses (remembers the program names along the way)
  public static uint[] Tree(uint root) {
    Dictionary<uint, uint> parent = new Dictionary<uint, uint>();
    names = new Dictionary<uint, string>();
    IntPtr snap = CreateToolhelp32Snapshot(2, 0);
    if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return new uint[] { root };
    try {
      PROCESSENTRY32W e = new PROCESSENTRY32W();
      e.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W));
      if (Process32FirstW(snap, ref e)) { do { parent[e.th32ProcessID] = e.th32ParentProcessID; names[e.th32ProcessID] = e.szExeFile; } while (Process32NextW(snap, ref e)); }
    } finally { CloseHandle(snap); }
    HashSet<uint> set = new HashSet<uint>();
    set.Add(root);
    bool grew = true;
    while (grew) {
      grew = false;
      foreach (KeyValuePair<uint, uint> kv in parent) {
        if (kv.Key != 0 && !set.Contains(kv.Key) && set.Contains(kv.Value)) { set.Add(kv.Key); grew = true; }
      }
    }
    uint[] arr = new uint[set.Count];
    set.CopyTo(arr);
    return arr;
  }

  // processes with this program name (e.g. quicksfv.exe); names from the last Tree()
  public static uint[] Named(uint[] pids, string exe) {
    List<uint> r = new List<uint>();
    foreach (uint pid in pids) {
      string n;
      if (names.TryGetValue(pid, out n) && n != null && string.Equals(n, exe, StringComparison.OrdinalIgnoreCase)) r.Add(pid);
    }
    return r.ToArray();
  }

  // only the actual Inno Setup (setup.tmp from the temp folder); names from the last Tree()
  public static uint[] SetupOnly(uint[] pids) {
    List<uint> r = new List<uint>();
    foreach (uint pid in pids) {
      string n;
      if (names.TryGetValue(pid, out n) && n != null && n.EndsWith(".tmp", StringComparison.OrdinalIgnoreCase)) r.Add(pid);
    }
    return r.ToArray();
  }

  static List<IntPtr> TopWindows(uint[] pids) {
    HashSet<uint> want = new HashSet<uint>(pids);
    List<IntPtr> list = new List<IntPtr>();
    EnumWindows(delegate (IntPtr h, IntPtr l) { uint pid; GetWindowThreadProcessId(h, out pid); if (want.Contains(pid)) list.Add(h); return true; }, IntPtr.Zero);
    return list;
  }

  // hide visible windows of the setup; returns the number of newly hidden ones
  public static int Hide(uint[] pids) {
    int n = 0;
    foreach (IntPtr h in TopWindows(pids)) { if (IsWindowVisible(h)) { ShowWindow(h, 0); n++; } }
    return n;
  }

  // values of all progress bars (0..1) in the windows of the setup, in window order
  public static double[] Bars(uint[] pids) {
    List<double> res = new List<double>();
    foreach (IntPtr top in TopWindows(pids)) {
      EnumChildWindows(top, delegate (IntPtr h, IntPtr l) {
        StringBuilder sb = new StringBuilder(256);
        GetClassName(h, sb, 256);
        if (sb.ToString().IndexOf("progress", StringComparison.OrdinalIgnoreCase) >= 0) {
          long hi = SendMessage(h, 0x407, IntPtr.Zero, IntPtr.Zero).ToInt64();
          long lo = SendMessage(h, 0x407, new IntPtr(1), IntPtr.Zero).ToInt64();
          long pos = SendMessage(h, 0x408, IntPtr.Zero, IntPtr.Zero).ToInt64();
          if (hi > lo) res.Add(Math.Max(0.0, Math.Min(1.0, (double)(pos - lo) / (double)(hi - lo))));
        }
        return true;
      }, IntPtr.Zero);
    }
    return res.ToArray();
  }

  // mute the audio sessions of the processes (default output device); returns the number of newly muted ones
  public static int Mute(uint[] pids) {
    HashSet<uint> want = new HashSet<uint>(pids);
    int n = 0;
    IIrisMMDeviceEnumerator en = (IIrisMMDeviceEnumerator)(new IrisMMDeviceEnumerator());
    for (int role = 0; role < 3; role++) {
      IIrisMMDevice dev;
      if (en.GetDefaultAudioEndpoint(0, role, out dev) != 0 || dev == null) continue;
      Guid iid = typeof(IIrisAudioSessionManager2).GUID;
      object o;
      if (dev.Activate(ref iid, 23, IntPtr.Zero, out o) != 0 || o == null) continue;
      IIrisAudioSessionEnumerator se;
      if (((IIrisAudioSessionManager2)o).GetSessionEnumerator(out se) != 0 || se == null) continue;
      int count;
      if (se.GetCount(out count) != 0) continue;
      for (int i = 0; i < count; i++) {
        IIrisAudioSessionControl2 s;
        if (se.GetSession(i, out s) != 0 || s == null) continue;
        uint pid;
        if (s.GetProcessId(out pid) != 0 || !want.Contains(pid)) continue;
        IIrisSimpleAudioVolume v = s as IIrisSimpleAudioVolume;
        if (v == null) continue;
        bool muted;
        Guid ctx = Guid.Empty;
        if (v.GetMute(out muted) == 0 && !muted) { v.SetMute(true, ref ctx); n++; }
      }
    }
    return n;
  }
}
'@
  } catch { $helper = $false; Write-Status @{ p = -1; err = 'helper: ' + $_.Exception.Message } }

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $j.file
  $psi.WorkingDirectory = $j.cwd
  $psi.Arguments = $j.args
  $psi.UseShellExecute = $false
  $p = [System.Diagnostics.Process]::Start($psi)
  $root = [uint32]$p.Id
  $hidden = 0
  $muted = 0
  while (-not $p.HasExited) {
    if (Test-Cancel) {
      $ids = @($root)
      if ($helper) { $ids = [IrisSetup]::Tree($root) }
      foreach ($id in $ids) { try { Stop-Process -Id $id -Force } catch {} }
      Write-Status @{ p = -1; canceled = $true }
      exit 5
    }
    if ($helper) {
      try {
        $tree = [IrisSetup]::Tree($root)
        # install done and QuickSFV started: skip the rest (file check, web page, host.cmd)
        if ($j.finish -and $j.log -and ([IrisSetup]::Named($tree, 'quicksfv.exe')).Length -gt 0) {
          $txt = ''
          try {
            $fs = New-Object System.IO.FileStream($j.log, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
            $sr = New-Object System.IO.StreamReader($fs)
            $txt = $sr.ReadToEnd()
            $sr.Close()
          } catch {}
          if ($txt -match 'Installation process succeeded') {
            foreach ($id in $tree) { try { Stop-Process -Id $id -Force } catch {} }
            $fw = 0
            $ra = 0
            if ($j.firewall) { $fw = Add-Firewall $j.firewall; $ra = Remove-RunAsAdmin $j.firewall }
            Write-Status @{ p = 1; done = $true; code = 0; early = $true; hidden = $hidden; muted = $muted; fw = $fw; runasadmin = $ra }
            exit 0
          }
        }
        $inno = [IrisSetup]::SetupOnly($tree)
        if ($j.hide) { $hidden += [IrisSetup]::Hide($inno) }
        if ($j.mute) { $muted += [IrisSetup]::Mute($tree) }
        $bars = [IrisSetup]::Bars($inno)
        $pv = -1
        if ($bars.Length -gt 1) { $pv = $bars[1] } elseif ($bars.Length -gt 0) { $pv = $bars[0] }
        Write-Status @{ p = $pv; bars = $bars; hidden = $hidden; muted = $muted; procs = $tree.Length }
      } catch { Write-Status @{ p = -1; err = $_.Exception.Message } }
    }
    Start-Sleep -Milliseconds 700
  }
  $p.WaitForExit()
  $fw = 0
  $ra = 0
  if ($p.ExitCode -eq 0 -and $j.firewall) { $fw = Add-Firewall $j.firewall; $ra = Remove-RunAsAdmin $j.firewall }
  Write-Status @{ p = 1; done = $true; code = $p.ExitCode; hidden = $hidden; muted = $muted; fw = $fw; runasadmin = $ra }
  exit $p.ExitCode
} catch {
  Write-Status @{ p = -1; err = $_.Exception.Message }
  exit 9998
}
