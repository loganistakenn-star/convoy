# Keeps test windows behind whatever the person is doing, and never lets them take the keyboard.
# behind.ps1 -List '1 2 3' [-Seconds 900]   (child processes are included)
param([string]$List, [int]$Seconds = 900)
$Ids = @($List -split '[ ,]+' | Where-Object { $_ } | ForEach-Object { [int]$_ })
Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Behind {
  delegate bool Each(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint flags);
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] static extern IntPtr GetLong(IntPtr h, int i);
  [DllImport("user32.dll", EntryPoint="SetWindowLongPtrW")] static extern IntPtr SetLong(IntPtr h, int i, IntPtr v);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
  static IntPtr last = IntPtr.Zero; static HashSet<IntPtr> done = new HashSet<IntPtr>();
  public static int Push(uint[] ids) {
    var mine = new HashSet<uint>(ids); uint pid; int n = 0;
    IntPtr front = GetForegroundWindow(); GetWindowThreadProcessId(front, out pid);
    bool stolen = mine.Contains(pid); if (!stolen && front != IntPtr.Zero) last = front;
    EnumWindows((h, p) => { uint o; GetWindowThreadProcessId(h, out o);
      if (mine.Contains(o) && IsWindowVisible(h) && (stolen || !done.Contains(h))) {
        SetLong(h, -20, (IntPtr)(GetLong(h, -20).ToInt64() | 0x08000000));
        SetWindowPos(h, (IntPtr)1, 0, 0, 0, 0, 0x4013); done.Add(h); n++; } return true; }, IntPtr.Zero);
    // The window that was in front may have been closed since. Then the next one that is not ours gets its place.
    if (stolen && (last == IntPtr.Zero || !IsWindowVisible(last))) { last = IntPtr.Zero;
      EnumWindows((h, p) => { uint o; GetWindowThreadProcessId(h, out o); if (!mine.Contains(o) && IsWindowVisible(h) && !IsIconic(h) && GetWindowTextLength(h) > 0 && (GetLong(h, -20).ToInt64() & 0x08000080) == 0) { last = h; return false; } return true; }, IntPtr.Zero);
      if (last == IntPtr.Zero) last = GetShellWindow(); }
    if (stolen) SetForegroundWindow(last);
    return n;
  }
}
'@
$end = (Get-Date).AddSeconds($Seconds); $all = @(); $next = Get-Date
while ((Get-Date) -lt $end) {
  if ((Get-Date) -ge $next) {
    $next = (Get-Date).AddSeconds(2)
    $procs = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId
    $all = @($Ids | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
    if (!$all) { break }
    do { $n = $all.Count; $all = @(@($all) + @($procs | Where-Object { $all -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId }) | Select-Object -Unique) } while ($all.Count -gt $n)
    foreach ($i in $all) { try { $p = Get-Process -Id $i -ErrorAction Stop; if ($p.PriorityClass -eq 'Normal' -or $p.PriorityClass -eq 'AboveNormal' -or $p.PriorityClass -eq 'High') { $p.PriorityClass = 'BelowNormal' } } catch {} }
  }
  [void][Behind]::Push([uint32[]]$all)
  Start-Sleep -Milliseconds 60
}
