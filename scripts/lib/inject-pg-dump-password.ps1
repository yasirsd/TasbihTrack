$ErrorActionPreference = "Stop"

if (-not $env:TASBIHTRACK_NATIVE_AUTH_PASSWORD) {
  throw "Native auth probe password is missing."
}
if (-not $env:TASBIHTRACK_NATIVE_PG_DUMP) {
  throw "pg_dump path is missing."
}

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class NativeConsole {
  public const ushort KEY_EVENT = 0x0001;
  public const ushort VK_RETURN = 0x0D;

  [StructLayout(LayoutKind.Sequential)]
  public struct KEY_EVENT_RECORD {
    public int bKeyDown;
    public ushort wRepeatCount;
    public ushort wVirtualKeyCode;
    public ushort wVirtualScanCode;
    public char UnicodeChar;
    public uint dwControlKeyState;
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct INPUT_RECORD {
    [FieldOffset(0)] public ushort EventType;
    [FieldOffset(4)] public KEY_EVENT_RECORD KeyEvent;
  }

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool AttachConsole(uint dwProcessId);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool FreeConsole();

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern IntPtr CreateFile(
    string lpFileName,
    uint dwDesiredAccess,
    uint dwShareMode,
    IntPtr lpSecurityAttributes,
    uint dwCreationDisposition,
    uint dwFlagsAndAttributes,
    IntPtr hTemplateFile
  );

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr hObject);

  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool WriteConsoleInput(
    IntPtr hConsoleInput,
    INPUT_RECORD[] lpBuffer,
    uint nLength,
    out uint lpNumberOfEventsWritten
  );

  public static uint TryAttach(uint pid) {
    if (AttachConsole(pid)) return 0;
    return (uint)Marshal.GetLastWin32Error();
  }

  public static void SendText(string text) {
    IntPtr handle = CreateFile("CONIN$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
    if (handle == IntPtr.Zero || handle == new IntPtr(-1)) {
      throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
    try {
      foreach (char ch in text) {
        SendChar(handle, ch, 0);
      }
      SendChar(handle, '\r', VK_RETURN);
    } finally {
      CloseHandle(handle);
    }
  }

  private static void SendChar(IntPtr handle, char ch, ushort vk) {
    INPUT_RECORD down = new INPUT_RECORD();
    down.EventType = KEY_EVENT;
    down.KeyEvent.bKeyDown = 1;
    down.KeyEvent.wRepeatCount = 1;
    down.KeyEvent.wVirtualKeyCode = vk;
    down.KeyEvent.UnicodeChar = ch;
    INPUT_RECORD up = down;
    up.KeyEvent.bKeyDown = 0;
    INPUT_RECORD[] records = new INPUT_RECORD[] { down, up };
    uint written;
    if (!WriteConsoleInput(handle, records, 2, out written) || written != 2) {
      throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
  }
}
"@

$outFile = $env:TASBIHTRACK_NATIVE_DUMP_FILE
$argString = @(
  "--format=custom",
  "--schema=public",
  "--no-owner",
  "--no-acl",
  "--password",
  "--file", "`"$outFile`"",
  "--host", $env:TASBIHTRACK_NATIVE_HOST,
  "--port", $env:TASBIHTRACK_NATIVE_PORT,
  "--username", $env:TASBIHTRACK_NATIVE_USER,
  "--dbname", $env:TASBIHTRACK_NATIVE_DATABASE
) -join " "

$proc = Start-Process -FilePath $env:TASBIHTRACK_NATIVE_PG_DUMP -ArgumentList $argString -PassThru
Start-Sleep -Milliseconds 1000
if ($proc.HasExited) {
  exit $proc.ExitCode
}

[void][NativeConsole]::FreeConsole()
$attachError = [NativeConsole]::TryAttach([uint32]$proc.Id)
if ($attachError -ne 0) {
  if (-not $proc.HasExited) { $proc.Kill() }
  throw "Could not attach to the pg_dump console."
}

try {
  [NativeConsole]::SendText([string]$env:TASBIHTRACK_NATIVE_AUTH_PASSWORD)
} catch {
  if (-not $proc.HasExited) { $proc.Kill() }
  throw
}

$exited = $proc.WaitForExit(20000)
if (-not $exited -and -not $proc.HasExited) {
  $proc.Kill()
  throw "pg_dump native password prompt timed out."
}
[void][NativeConsole]::FreeConsole()
exit $proc.ExitCode
