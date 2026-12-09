# Baram Jarvis - local launcher + tiny web server (ASCII only on purpose: PowerShell 5.1 reads BOM-less files as ANSI)
#   - serves web/ and data/ on http://localhost:<Port>/ (localhost only)
#   - opens the HUD as a Chrome/Edge app window with its own profile, keeps it always-on-top
#   - /api/update pulls the newest encyclopedia data from the source page the user shared
#   - exits by itself when the HUD window is closed
param([int]$Port = 47600, [switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
$Root   = Split-Path -Parent $MyInvocation.MyCommand.Path
$Web    = Join-Path $Root 'web'
$Data   = Join-Path $Root 'data'
$Source = 'https://4e5279dc-586c-41ec-a004-e9464302dd7c.frame.claudeusercontent.com/_f/current/'
$Base   = "http://localhost:$Port/"
$Marker = 'BARAM-JARVIS'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class JWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  public static IntPtr Find(string marker) {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      StringBuilder c = new StringBuilder(64);
      GetClassName(h, c, 64);
      if (!c.ToString().StartsWith("Chrome_WidgetWin")) return true;
      StringBuilder t = new StringBuilder(256);
      GetWindowText(h, t, 256);
      if (t.ToString().IndexOf(marker, StringComparison.Ordinal) < 0) return true;
      found = h; return false;
    }, IntPtr.Zero);
    return found;
  }
  // ---- docking onto the game window: we only READ the game window's place and size, and move/clip OUR OWN window ----
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr h, IntPtr rgn, bool redraw);
  [DllImport("user32.dll")] static extern int GetWindowRgn(IntPtr h, IntPtr rgn);
  [DllImport("gdi32.dll")] static extern IntPtr CreatePolygonRgn(POINT[] pts, int n, int mode);
  [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int l, int t, int r, int b);
  [DllImport("gdi32.dll")] static extern bool EqualRgn(IntPtr a, IntPtr b);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int val, int size);
  public static void DpiAware() { try { SetProcessDPIAware(); } catch (Exception) { } }
  public static bool Alive(IntPtr h) { return h != IntPtr.Zero && IsWindow(h) && IsWindowVisible(h); }
  public static bool Min(IntPtr h) { return IsIconic(h); }
  public static IntPtr FindGame() {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      StringBuilder c = new StringBuilder(64);
      GetClassName(h, c, 64);
      if (c.ToString() != "UnityWndClass") return true;
      StringBuilder t = new StringBuilder(256);
      GetWindowText(h, t, 256);
      string s = t.ToString();
      // "MapleStory Worlds-<Baram-ui-nara> ..." (the Korean game name is built from code points to keep this file ASCII)
      if (!s.StartsWith("MapleStory Worlds", StringComparison.Ordinal) || s.IndexOf(new string(new char[] { (char)0xBC14, (char)0xB78C, (char)0xC758, (char)0xB098, (char)0xB77C }), StringComparison.Ordinal) < 0) return true;
      found = h; return false;
    }, IntPtr.Zero);
    return found;
  }
  // client area of a window in screen coordinates: {x, y, w, h}; null when empty
  public static int[] Client(IntPtr h) {
    RECT r; if (!GetClientRect(h, out r) || r.R < 200 || r.B < 200) return null;
    POINT p = new POINT(); if (!ClientToScreen(h, ref p)) return null;
    return new int[] { p.X, p.Y, r.R, r.B };
  }
  public static int[] Rect(IntPtr h) { RECT r; if (!GetWindowRect(h, out r)) return null; return new int[] { r.L, r.T, r.R - r.L, r.B - r.T }; }
  // true when the game, our window, or something our window opened (a permission bubble) is the active window
  public static bool InFront(IntPtr hud, IntPtr game) {
    IntPtr fg = GetForegroundWindow();
    if (fg == game || fg == hud) return true;
    uint a, b; GetWindowThreadProcessId(fg, out a); GetWindowThreadProcessId(hud, out b);
    return a == b;
  }
  // our window without the system-drawn frame and backdrop: they ignore the clipping shape and would show as a grey slab around it.
  // attribute 38 = system backdrop (1 none, 0 automatic), attribute 2 = frame drawing (1 off, 0 by window style)
  public static void Bare(IntPtr hud, bool on) { int v = on ? 1 : 0; DwmSetWindowAttribute(hud, 38, ref v, 4); v = on ? 1 : 0; DwmSetWindowAttribute(hud, 2, ref v, 4); }
  // SWP_NOZORDER | SWP_NOACTIVATE = 0x14
  public static void Place(IntPtr hud, int x, int y, int w, int h) {
    RECT r; GetWindowRect(hud, out r);
    if (r.L == x && r.T == y && r.R - r.L == w && r.B - r.T == h) return;
    SetWindowPos(hud, IntPtr.Zero, x, y, w, h, 0x14);
  }
  // visible shape of our window: a polygon given as x,y pairs relative to our window. Only touched when it differs.
  public static void Shape(IntPtr hud, int[] xy) {
    POINT[] p = new POINT[xy.Length / 2];
    for (int i = 0; i < p.Length; i++) { p[i].X = xy[2 * i]; p[i].Y = xy[2 * i + 1]; }
    IntPtr want = CreatePolygonRgn(p, p.Length, 2);
    IntPtr cur = CreateRectRgn(0, 0, 0, 0);
    bool same = GetWindowRgn(hud, cur) > 1 && EqualRgn(cur, want);
    DeleteObject(cur);
    if (same) { DeleteObject(want); return; }
    SetWindowRgn(hud, want, true);   // the system owns the region from here
  }
  public static void NoShape(IntPtr hud) { SetWindowRgn(hud, IntPtr.Zero, true); }
  // front: always-on-top while the game (or our window) is being used. Otherwise: directly above the game window,
  // so whatever covers the game covers us too and we never float over other programs.
  public static void Order(IntPtr hud, IntPtr game, bool front) {
    bool top = (GetWindowLong(hud, -20) & 8) != 0;
    if (front) { if (!top) SetWindowPos(hud, new IntPtr(-1), 0, 0, 0, 0, 0x13); return; }
    if (top) SetWindowPos(hud, new IntPtr(-2), 0, 0, 0, 0, 0x13);
    IntPtr above = GetWindow(game, 3);
    IntPtr v = above;
    while (v != IntPtr.Zero && v != hud && !IsWindowVisible(v)) v = GetWindow(v, 3);
    if (v == hud) return;
    if (above == IntPtr.Zero || (GetWindowLong(above, -20) & 8) != 0) SetWindowPos(hud, IntPtr.Zero, 0, 0, 0, 0, 0x13);
    else SetWindowPos(hud, above, 0, 0, 0, 0, 0x13);
  }
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  public static void Close(IntPtr h) { PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); }     // WM_CLOSE, as the X button would
  // 7 = minimize without activating, 4 = show again without activating
  public static void MinMax(IntPtr hud, bool min) { if (min) { if (!IsIconic(hud)) ShowWindow(hud, 7); } else if (IsIconic(hud)) ShowWindow(hud, 4); }
  // SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE = 0x13 : only the z-order changes, the game keeps focus
  public static bool Top(IntPtr h, bool on) { return SetWindowPos(h, on ? new IntPtr(-1) : new IntPtr(-2), 0, 0, 0, 0, 0x13); }
  public static void Show(IntPtr h) { if (IsIconic(h)) ShowWindow(h, 9); SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, 0x43); }
}
"@

[JWin]::DpiAware()      # real pixels from the window calls, also on scaled displays

# ---------- reading the player's HP / MP / EXP off the game's status panel ----------
# We take the game's own picture of its window (PrintWindow), look only at three small rows of the status panel (bottom right)
# and match the number glyphs by shape. Nothing is read from the game's memory and no picture is kept or sent anywhere.
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.IO;
using System.Text;
using System.Drawing;
using System.Drawing.Imaging;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
public static class JStat {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  const int GW = 8, GH = 10;
  // Shapes of the green number font: each glyph squeezed onto an 8x10 grid, one digit 0-9 per cell = how much of the cell is ink.
  // M = the "ten thousand" unit sign, E = the "hundred million" unit sign.
  static readonly string[] Known = {
    "9", "00099990024974944794209999900099999000999999999947999994024479900244794004999900",
    "M", "99994490997744949944449999774494999944900000000044200000994000009974444499999999",
    "2", "00499900027999404774499044200990000009900000099000024940002794000279944404999999",
    "0", "00099900004999404494449499900099999000999990009999900099999000994494449400999990",
    "7", "04999999479999994444449900000099000049900009990002497400049940009999400099900000",
    "5", "04999999049999944794444099900000999999009999999044447990000049900009999099999900",
    "3", "04999999049999999999999900009940000994000499940004999400000999400000994099999940",
    "E", "09940049099400499004449990044499099400490000000000000000999999999999999900000499",
    "4", "00000099000000990000499900099999049940999990009999900099999999999999999900000099"
  };
  // 1, 6 and 8 as they look in the panel's other number fonts (used only for a glyph that is none of the above)
  static readonly string[] Guess = {
    "1", "00099400049994009999940000099400000994000009940000099400024997440499999999999940",
    "1", "00099900024999004799990044499900000999000009990000099900000999000499999999999990",
    "8", "00999940099404990994499900999940049997204944772099004940990279409904994009999400",
    "6", "00009999000499740249442004994420479447749990049999900499999099999999994004999400",
    "6", "00004999000479940249744004997440479444949990009999900099999049999999999004999900"
  };
  static Bitmap Shot(IntPtr h) {
    if (IsIconic(h)) return null;
    RECT r; if (!GetClientRect(h, out r) || r.R < 600 || r.B < 340) return null;
    Bitmap b = new Bitmap(r.R, r.B, PixelFormat.Format32bppArgb);
    using (Graphics g = Graphics.FromImage(b)) { IntPtr dc = g.GetHdc(); bool ok = PrintWindow(h, dc, 3); g.ReleaseHdc(dc); if (!ok) { b.Dispose(); return null; } }
    return b;
  }
  static double Dist(string a, string b) { int s = 0; for (int i = 0; i < GW * GH; i++) s += Math.Abs(a[i] - b[i]); return s / (9.0 * GW * GH); }
  static char Classify(string bits) {
    double bd = 9; char best = '?';
    for (int i = 0; i < Known.Length; i += 2) { double d = Dist(bits, Known[i + 1]); if (d < bd) { bd = d; best = Known[i][0]; } }
    if (bd <= 0.17) return best;
    bd = 9; best = '?';
    for (int i = 0; i < Guess.Length; i += 2) { double d = Dist(bits, Guess[i + 1]); if (d < bd) { bd = d; best = Guess[i][0]; } }
    return bd <= 0.30 ? best : '?';
  }
  // one row of the panel -> its text, e.g. "9M200"; "" when nothing is there
  static string Row(Bitmap bmp, int x0, int y0, int w, int h, double k) {
    if (x0 < 0 || y0 < 0 || x0 + w > bmp.Width || y0 + h > bmp.Height) return "";
    bool[] m = new bool[w * h]; int[] col = new int[w];
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
      Color c = bmp.GetPixel(x0 + x, y0 + y);
      if (c.G > c.R + 12 && c.G > c.B + 24 && c.G > 60) { m[y * w + x] = true; col[x]++; }      // the green of the digits
    }
    int gap = Math.Max(2, (int)Math.Round(4.0 * k)), minInk = Math.Max(6, (int)(14 * k * k)), minH = Math.Max(5, (int)(9 * k));
    StringBuilder o = new StringBuilder();
    int s = -1, last = -1;
    for (int x = 0; x <= w; x++) {
      bool on = x < w && col[x] > 0;
      if (on) { if (s < 0) s = x; last = x; }
      if (s >= 0 && (x == w || (!on && x - last > gap))) {
        int ya = h, yb = -1, ink = 0;
        for (int y = 0; y < h; y++) for (int xx = s; xx <= last; xx++) if (m[y * w + xx]) { ink++; if (y < ya) ya = y; if (y > yb) yb = y; }
        if (ink >= minInk && yb - ya + 1 >= minH) {
          int gw = last - s + 1, gh = yb - ya + 1; StringBuilder bits = new StringBuilder();
          for (int gy = 0; gy < GH; gy++) for (int gx = 0; gx < GW; gx++) {
            int xa = s + gx * gw / GW, xb = s + (gx + 1) * gw / GW, yc = ya + gy * gh / GH, yd = ya + (gy + 1) * gh / GH;
            if (xb <= xa) xb = xa + 1; if (yd <= yc) yd = yc + 1;
            int n = 0, t = 0; for (int y = yc; y < yd; y++) for (int xx = xa; xx < xb; xx++) { t++; if (m[y * w + xx]) n++; }
            bits.Append((char)('0' + (int)Math.Round(9.0 * n / t)));
          }
          o.Append(Classify(bits.ToString()));
        }
        s = -1;
      }
    }
    return o.ToString();
  }
  // "35E4757M" -> 3547570000 ; -1 when the text is not a clean number
  static long Value(string s) {
    if (s == null || s.Length == 0 || s.Length > 12 || s.IndexOf('?') >= 0) return -1;
    long total = 0, cur = 0; int digits = 0, lastUnit = 3; bool any = false;
    foreach (char c in s) {
      if (c >= '0' && c <= '9') { cur = cur * 10 + (c - '0'); digits++; any = true; if (digits > 9) return -1; }
      else {
        int u = c == 'E' ? 2 : 1;
        if (u >= lastUnit || digits == 0 || digits > 4) return -1;
        total += cur * (u == 2 ? 100000000L : 10000L); cur = 0; digits = 0; lastUnit = u;
      }
    }
    if (!any || (lastUnit < 3 && digits > 4)) return -1;
    return total + cur;
  }
  // "hp,mp,xp" (each -1 when unreadable); "" when the game picture could not be taken. Rows measured on a 1927x1084 picture.
  public static string Read(IntPtr game) {
    using (Bitmap bmp = Shot(game)) {
      if (bmp == null) return "";
      double k = bmp.Width / 1927.0, ky = bmp.Height / 1084.0;
      int x0 = (int)Math.Round(1668 * k), w = (int)Math.Round(232 * k);
      long hp = Value(Row(bmp, x0, (int)Math.Round(910 * ky), w, (int)Math.Round(29 * ky), k));
      long mp = Value(Row(bmp, x0, (int)Math.Round(940 * ky), w, (int)Math.Round(28 * ky), k));
      long xp = Value(Row(bmp, x0, (int)Math.Round(969 * ky), w, (int)Math.Round(30 * ky), k));
      return hp + "," + mp + "," + xp;
    }
  }
  // the name row of the panel (name, job sign, level), enlarged, as PNG bytes: for reading the job sign
  public static byte[] NameRow(IntPtr game) {
    using (Bitmap bmp = Shot(game)) {
      if (bmp == null) return null;
      double k = bmp.Width / 1927.0, ky = bmp.Height / 1084.0;
      Rectangle src = new Rectangle((int)Math.Round(1590 * k), (int)Math.Round(838 * ky), (int)Math.Round(310 * k), (int)Math.Round(36 * ky));
      if (src.Right > bmp.Width || src.Bottom > bmp.Height) return null;
      using (Bitmap big = new Bitmap(970, 148)) {
        using (Graphics g = Graphics.FromImage(big)) {
          g.Clear(Color.Black); g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.PixelOffsetMode = PixelOffsetMode.Half;
          g.DrawImage(bmp, new Rectangle(20, 20, 930, 108), src, GraphicsUnit.Pixel);
        }
        using (MemoryStream ms = new MemoryStream()) { big.Save(ms, ImageFormat.Png); return ms.ToArray(); }
      }
    }
  }
}
"@
$script:Stat = @{ hp = -1; mp = -1; xp = -1; at = [DateTime]::MinValue; ok = [DateTime]::MinValue; job = 0; jobAt = [DateTime]::MinValue; wantJob = $false }
$script:Ocr = $null
$script:Push = ''

# job sign on the status panel (one Chinese character) -> class id of jobs.json (1 warrior, 2 rogue, 3 mage, 4 poet); 0 when unsure.
# Uses the text recognition that is built into Windows; the digits are not read this way (it cannot read that font).
function Get-JobId($game) {
  try {
    if (-not $script:Ocr) {
      Add-Type -AssemblyName System.Runtime.WindowsRuntime
      $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
      $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
      $null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
      $m = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
      $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language 'ko'))
      if (-not $eng) { $script:Ocr = @{ eng = $null }; return 0 }
      $script:Ocr = @{ eng = $eng; asTask = $m }
    }
    if (-not $script:Ocr.eng) { return 0 }
    $png = [JStat]::NameRow($game)
    if (-not $png) { return 0 }
    $wait = { param($op, [Type]$t) $task = $script:Ocr.asTask.MakeGenericMethod($t).Invoke($null, @($op)); if (-not $task.Wait(6000)) { throw 'timeout' }; $task.Result }
    $ms = New-Object IO.MemoryStream (, $png)
    $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
    $dec = & $wait ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $sb = & $wait ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = & $wait ($script:Ocr.eng.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
    $map = @{ 0x528D = 1; 0x5263 = 1; 0x5292 = 1; 0x5251 = 1; 0x5200 = 2; 0x546A = 3; 0x5492 = 3; 0x4ED9 = 4 }
    foreach ($ch in ([string]$res.Text).ToCharArray()) { $id = $map[[int]$ch]; if ($id) { return $id } }
  } catch { }
  return 0
}
function Update-Stat {
  $d = $script:Dock; $s = $script:Stat; $now = Get-Date
  if (-not $d.docked -or ($now - $s.at).TotalSeconds -lt 4) { return }
  if (-not [JWin]::Alive($d.game) -or [JWin]::Min($d.game)) { return }
  $s.at = $now
  try {
    $p = ([JStat]::Read($d.game)) -split ','
    if ($p.Count -eq 3) { $s.hp = [long]$p[0]; $s.mp = [long]$p[1]; $s.xp = [long]$p[2]; $s.ok = $now }
  } catch { }
  if ($s.wantJob -and $s.job -eq 0 -and ($now - $s.jobAt).TotalSeconds -gt 30) { $s.jobAt = $now; $s.job = Get-JobId $d.game }
}
# a query value straight from the raw address, decoded as UTF-8 (the listener's own decoding garbles Korean)
function Get-Q($req, [string]$name) {
  $raw = [string]$req.RawUrl; $i = $raw.IndexOf('?')
  if ($i -lt 0) { return '' }
  foreach ($pair in $raw.Substring($i + 1).Split('&')) {
    $kv = $pair.Split('=', 2)
    if ($kv[0] -eq $name) { if ($kv.Count -lt 2) { return '' }; return [Uri]::UnescapeDataString($kv[1].Replace('+', ' ')) }
  }
  return ''
}
# text -> JSON string body, ASCII only
function ConvertTo-JsonText([string]$t) {
  $sb = New-Object Text.StringBuilder
  foreach ($ch in $t.ToCharArray()) {
    $c = [int]$ch
    if ($c -eq 34 -or $c -eq 92) { [void]$sb.Append('\').Append($ch) }
    elseif ($c -lt 32 -or $c -gt 126) { [void]$sb.Append('\u' + $c.ToString('x4')) }
    else { [void]$sb.Append($ch) }
  }
  $sb.ToString()
}

function Find-Hud([int]$tries = 1) {
  for ($i = 0; $i -lt $tries; $i++) {
    $h = [JWin]::Find($Marker)
    if ($h -ne [IntPtr]::Zero) { return $h }
    if ($i + 1 -lt $tries) { Start-Sleep -Milliseconds 200 }
  }
  return [IntPtr]::Zero
}

# ---------- docking: keep our window sitting on the game's right-hand (item) panel ----------
# Measured on a 1927x1084 game client area. Our page is a 426x646 box whose top-left sits at (1468,28) of the game picture:
#   a chip 256 wide whose bottom edge is at y=72 and whose height the page chooses (60, or 72 with the promotion gauge row);
#   it is always visible and lands on the empty part of the panel's header, left of the two round icons.
#   While an answer is open, a card from y=72 down, as tall as the page says it needs (at most 574, ending above the chat log).
# The shape is a polygon with cut corners; the page draws its frame along the same polygon.
$script:Dock = @{ on = $false; mode = 'mini'; h = 574; c = 60; bx = 8; top = 32; docked = $false; k = 1.0
                  hud = [IntPtr]::Zero; game = [IntPtr]::Zero; seek = [DateTime]::MinValue; bare = [DateTime]::MinValue }
function Update-Dock {
  $d = $script:Dock; $now = Get-Date
  if (-not [JWin]::Alive($d.hud) -or ($now - $d.seek).TotalSeconds -gt 3 -or ($d.on -and -not [JWin]::Alive($d.game))) {
    $d.hud = [JWin]::Find($Marker)
    $d.game = [IntPtr]::Zero
    if ($d.on) { $d.game = [JWin]::FindGame() }
    $d.seek = $now
  }
  $hud = $d.hud; $g = $d.game
  if ($hud -eq [IntPtr]::Zero) { return }
  if (-not $d.on -or $g -eq [IntPtr]::Zero) {
    if ($d.docked) { [JWin]::MinMax($hud, $false); [JWin]::NoShape($hud); [JWin]::Bare($hud, $false); [void][JWin]::Top($hud, $true); $d.docked = $false }
    return
  }
  if ([JWin]::Min($g)) { if ($d.docked) { [JWin]::MinMax($hud, $true) }; return }      # game minimized: we go with it
  $c = [JWin]::Client($g)
  if (-not $c) { return }
  if ($d.docked) { [JWin]::MinMax($hud, $false) }
  $k = $c[2] / 1927.0
  $X = $c[0] + [int][Math]::Round(0.76181 * $c[2]); $Y = $c[1] + [int][Math]::Round(0.02583 * $c[3])
  $W = [int][Math]::Round(426 * $k); $H = [int][Math]::Round(646 * $k)
  $bx = $d.bx; $tp = $d.top                                  # where the page starts inside our window (side border, title bar)
  if (-not $d.docked -or ($now - $d.bare).TotalSeconds -gt 2) { [JWin]::Bare($hud, $true); $d.bare = $now }
  [JWin]::Place($hud, $X - $bx, $Y - $tp, $W + 2 * $bx, $H + $tp + $bx)
  $cw = [int][Math]::Round(256 * $k); $cb = [int][Math]::Round(72 * $k); $ct = [int][Math]::Round((72 - $d.c) * $k); $cc = [int][Math]::Round(9 * $k)
  if ($d.mode -eq 'full') {
    $hc = [Math]::Min($H, $cb + [int][Math]::Round($d.h * $k))
    $pts = @($cc, $ct, ($cw - $cc), $ct, $cw, ($ct + $cc), $cw, $cb, ($W - $cc), $cb, $W, ($cb + $cc), $W, ($hc - $cc), ($W - $cc), $hc, $cc, $hc, 0, ($hc - $cc), 0, ($ct + $cc))
  } else {
    $pts = @($cc, $ct, ($cw - $cc), $ct, $cw, ($ct + $cc), $cw, ($cb - $cc), ($cw - $cc), $cb, $cc, $cb, 0, ($cb - $cc), 0, ($ct + $cc))
  }
  for ($i = 0; $i -lt $pts.Count; $i += 2) { $pts[$i] += $bx; $pts[$i + 1] += $tp }
  [JWin]::Shape($hud, [int[]]$pts)
  [JWin]::Order($hud, $g, [JWin]::InFront($hud, $g))
  $d.docked = $true; $d.k = $k
}
# ---------- data sync (ETag-conditional GETs against the shared encyclopedia page) ----------
$EtagFile = Join-Path $Data '.etags.json'
function Get-Etags {
  $h = @{}
  if (Test-Path $EtagFile) {
    try { (Get-Content $EtagFile -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $h[$_.Name] = [string]$_.Value } } catch {}
  }
  return $h
}
function Sync-One([string]$remote, [string]$local, [hashtable]$etags, [switch]$Json) {
  # returns 'new' | 'same' | 'fail' | 'missing'
  $dest = Join-Path $Data $local
  $req = [Net.HttpWebRequest]::Create($Source + $remote)
  $req.Timeout = 20000; $req.ReadWriteTimeout = 20000; $req.UserAgent = 'baram-jarvis'
  $req.AutomaticDecompression = [Net.DecompressionMethods]::GZip -bor [Net.DecompressionMethods]::Deflate
  if ((Test-Path $dest) -and $etags.ContainsKey($local)) { $req.Headers['If-None-Match'] = $etags[$local] }
  try {
    $res = $req.GetResponse()
  } catch [Net.WebException] {
    $r = $_.Exception.Response
    if ($r -and [int]$r.StatusCode -eq 304) { $r.Close(); return 'same' }
    if ($r -and [int]$r.StatusCode -eq 404) { $r.Close(); return 'missing' }
    if ($r) { $r.Close() }
    return 'fail'
  }
  try {
    $ms = New-Object IO.MemoryStream
    $res.GetResponseStream().CopyTo($ms)
    $bytes = $ms.ToArray()
    $etag = $res.Headers['ETag']
  } finally { $res.Close() }
  if ($bytes.Length -lt 2) { return 'fail' }
  if ($Json) {
    $a = [char]$bytes[0]; $z = [char]$bytes[$bytes.Length - 1]
    if (-not (($a -eq '{' -and $z -eq '}') -or ($a -eq '[' -and $z -eq ']'))) { return 'fail' }
  }
  $dir = Split-Path -Parent $dest
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
  if (Test-Path $dest) {
    $old = [IO.File]::ReadAllBytes($dest)
    $md5 = [Security.Cryptography.MD5]::Create()
    if ($old.Length -eq $bytes.Length -and [BitConverter]::ToString($md5.ComputeHash($old)) -eq [BitConverter]::ToString($md5.ComputeHash($bytes))) {
      if ($etag) { $etags[$local] = $etag }
      return 'same'
    }
  }
  $tmp = $dest + '.tmp'
  [IO.File]::WriteAllBytes($tmp, $bytes)
  Move-Item -Force $tmp $dest
  if ($etag) { $etags[$local] = $etag }
  return 'new'
}
function Sync-Data {
  $etags = Get-Etags
  $changed = New-Object Collections.ArrayList
  $failed = New-Object Collections.ArrayList
  foreach ($n in 'names', 'items', 'spells', 'world', 'quests', 'ach', 'notice', 'jobs', 'art') {
    $r = Sync-One "data/$n.json" "$n.json" $etags -Json
    if ($r -eq 'new') { [void]$changed.Add("$n.json") } elseif ($r -ne 'same') { [void]$failed.Add("$n.json") }
  }
  $r = Sync-One 'app.js' 'dogam-app.js.txt' $etags
  if ($r -eq 'new') { [void]$changed.Add('app.js') }
  foreach ($kind in 'icon', 'mob') {
    for ($k = 0; $k -lt 60; $k++) {
      $r = Sync-One "img/$kind/sheet$k.png" "img/$kind/sheet$k.png" $etags
      if ($r -eq 'new') { [void]$changed.Add("$kind$k") }
      if ($r -eq 'missing' -or $r -eq 'fail') { break }
    }
  }
  try { ($etags | ConvertTo-Json -Compress) | Set-Content -Path $EtagFile -Encoding ASCII } catch {}
  return @{ changed = @($changed); failed = @($failed) }
}

# ---------- AI helper: each person's own subscription, through the vendor's official command-line program ----------
# Nothing here ever sees a password or a token. Signing in happens in the vendor's own program and browser page, and that program
# keeps the login for itself. A question goes out only when the page asks for it (something the local encyclopedia could not answer).
#   codex  = ChatGPT subscription (OpenAI Codex)      claude = Claude subscription (Claude Code)
$AiDir = Join-Path $env:LOCALAPPDATA 'BaramJarvis\ai'
if (-not (Test-Path $AiDir)) { New-Item -ItemType Directory -Force $AiDir | Out-Null }
$script:Ai = @{ job = $null; id = 0; state = $null; stateAt = [DateTime]::MinValue }
$AiSchema = '{"type":"object","additionalProperties":false,"required":["kind","name","fixed","title","say","points","sources"],"properties":{"kind":{"type":"string","enum":["entry","answer","none"]},"name":{"type":"string"},"fixed":{"type":"string"},"title":{"type":"string"},"say":{"type":"string"},"points":{"type":"array","items":{"type":"string"}},"sources":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["title","url"],"properties":{"title":{"type":"string"},"url":{"type":"string"}}}}}}'
$AiWinget = @{ codex = 'OpenAI.Codex'; claude = 'Anthropic.ClaudeCode' }
$AiPage = @{ codex = 'https://developers.openai.com/codex/cli'; claude = 'https://claude.com/product/claude-code' }

function Find-OnPath([string[]]$names) {
  # also the search path as the registry has it now: a program installed while we run is not in our own PATH yet
  $dirs = @()
  foreach ($scope in 'Process', 'User', 'Machine') { $v = [Environment]::GetEnvironmentVariable('Path', $scope); if ($v) { $dirs += $v.Split(';') } }
  foreach ($d in ($dirs | Where-Object { $_ } | Select-Object -Unique)) {
    try {
      $d = [Environment]::ExpandEnvironmentVariables($d.Trim().Trim('"'))
      foreach ($name in $names) { $file = Join-Path $d $name; if (Test-Path -LiteralPath $file -PathType Leaf) { return $file } }
    } catch {}
  }
  return ''
}
function Find-AiExe([string]$p) {
  $c = @()
  try {
    if ($p -eq 'codex') {
      $c += (Find-OnPath @('codex.exe', 'codex.cmd'))
      $pk = Get-AppxPackage -Name 'OpenAI.Codex' -ErrorAction SilentlyContinue | Sort-Object Version -Descending | Select-Object -First 1     # the Codex desktop app carries the program
      if ($pk) { $c += (Join-Path $pk.InstallLocation 'app\resources\codex.exe') }
    } elseif ($p -eq 'claude') {
      $c += (Find-OnPath @('claude.exe', 'claude.cmd'))
      $c += (Join-Path $env:USERPROFILE '.local\bin\claude.exe')
      foreach ($g in (Join-Path $env:LOCALAPPDATA 'Claude-Data\*\claude-code\*\*\claude.exe'), (Join-Path $env:APPDATA 'Claude\claude-code\*\claude.exe')) {     # the copy inside the Claude desktop app
        $c += @(Get-ChildItem $g -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | ForEach-Object { $_.FullName })
      }
    }
  } catch {}
  foreach ($x in $c) { if ($x -and (Test-Path -LiteralPath $x -PathType Leaf)) { return [string]$x } }
  return ''
}
function New-AiPsi([string]$exe, [string]$argLine) {
  $psi = New-Object Diagnostics.ProcessStartInfo
  if ($exe -match '\.(cmd|bat)$') { $psi.FileName = $env:ComSpec; $psi.Arguments = '/d /s /c ""' + $exe + '" ' + $argLine + '"' }
  else { $psi.FileName = $exe; $psi.Arguments = $argLine }
  $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true; $psi.WorkingDirectory = $AiDir
  $psi.RedirectStandardInput = $true; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [Text.Encoding]::UTF8; $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
  # if we were started from inside a Claude session, these would point the program at that session instead of the person's own login
  foreach ($k in @($psi.EnvironmentVariables.Keys)) { if ($k -match '^(CLAUDECODE$|CLAUDE_CODE_|CLAUDE_AGENT_|CLAUDE_PID$|CLAUDE_PREVIEW_|ANTHROPIC_BASE_URL$)') { $psi.EnvironmentVariables.Remove($k) } }
  $psi.EnvironmentVariables['NO_COLOR'] = '1'
  return $psi
}
function Start-AiQuick([string]$exe, [string]$argLine) {
  try {
    $p = [Diagnostics.Process]::Start((New-AiPsi $exe $argLine)); $p.StandardInput.Close()
    return @{ p = $p; o = $p.StandardOutput.ReadToEndAsync(); e = $p.StandardError.ReadToEndAsync() }
  } catch { return $null }
}
function Wait-AiQuick($q, [int]$ms) {
  if (-not $q) { return @{ code = -2; out = '' } }
  if (-not $q.p.WaitForExit($ms)) { try { $q.p.Kill() } catch {}; return @{ code = -1; out = '' } }
  $text = ''
  try { if ($q.o.Wait(1500)) { $text += $q.o.Result }; if ($q.e.Wait(1500)) { $text += "`n" + $q.e.Result } } catch {}
  return @{ code = $q.p.ExitCode; out = $text }
}
# which programs are on this PC and whether each one is signed in (asked from the program itself; kept for a while)
function Get-AiState([bool]$fresh) {
  $a = $script:Ai
  if (-not $fresh -and $a.state -and ((Get-Date) - $a.stateAt).TotalSeconds -lt 90) { return $a.state }
  $st = @{}; $run = @{}
  foreach ($p in 'codex', 'claude') {
    $exe = Find-AiExe $p
    $st[$p] = @{ exe = $exe; login = 0 }
    if ($exe -and $p -eq 'codex') { $run[$p] = Start-AiQuick $exe 'login status' }
    elseif ($exe -and $p -eq 'claude') { $run[$p] = Start-AiQuick $exe 'auth status' }
  }
  if ($run.codex) { $r = Wait-AiQuick $run.codex 8000; if ($r.code -eq 0 -and $r.out -match 'Logged in') { $st.codex.login = 1 } }
  if ($run.claude) { $r = Wait-AiQuick $run.claude 8000; if ($r.out -match '"loggedIn"\s*:\s*true') { $st.claude.login = 1 } }
  $a.state = $st; $a.stateAt = Get-Date
  return $st
}
function Get-AiJson($st) {
  $parts = foreach ($p in 'codex', 'claude') { '"' + $p + '":{"inst":' + [int][bool]$st[$p].exe + ',"login":' + [int]$st[$p].login + '}' }
  return '{' + ($parts -join ',') + '}'
}
function Stop-AiJob {
  $j = $script:Ai.job
  if ($j) { try { if (-not $j.p.HasExited) { $j.p.Kill() } } catch {}; $script:Ai.job = $null }
}
# one question at a time. The program gets: web search, and nothing else - no commands, no file changes, no saved session.
function Start-AiJob([string]$p, [byte[]]$prompt) {
  Stop-AiJob
  $exe = (Get-AiState $false)[$p].exe
  if (-not $exe) { return 0 }
  $argLine = ''
  if ($p -eq 'codex') {
    $schema = Join-Path $AiDir 'answer.schema.json'
    [IO.File]::WriteAllText($schema, $AiSchema, (New-Object Text.UTF8Encoding $false))
    $argLine = 'exec --ignore-user-config --skip-git-repo-check --ephemeral -s read-only --disable shell_tool --disable unified_exec --disable apps --disable plugins --disable computer_use --disable browser_use' +
               ' --color never -c web_search=live -c model_reasoning_effort=low -C "' + $AiDir + '" --output-schema "' + $schema + '" -'
  } elseif ($p -eq 'claude') {
    $argLine = '-p --output-format text --model sonnet --tools "WebSearch,WebFetch" --allowedTools "WebSearch,WebFetch" --strict-mcp-config --no-session-persistence'
  }
  try {
    $proc = [Diagnostics.Process]::Start((New-AiPsi $exe $argLine))
    $w = $proc.StandardInput.BaseStream.WriteAsync($prompt, 0, $prompt.Length)       # the question goes in through the program's input, never through its command line
    $closed = $false
    if ($w.Wait(1500)) { try { $proc.StandardInput.Close() } catch {}; $closed = $true }
    $script:Ai.id++
    $script:Ai.job = @{ id = $script:Ai.id; name = $p; p = $proc; w = $w; closed = $closed; o = $proc.StandardOutput.ReadToEndAsync(); e = $proc.StandardError.ReadToEndAsync(); at = Get-Date }
    return $script:Ai.id
  } catch { return 0 }
}
function Get-AiPoll([int]$id) {
  $j = $script:Ai.job
  if (-not $j -or $j.id -ne $id) { return '{"ok":true,"state":"gone"}' }
  if (-not $j.closed -and $j.w.IsCompleted) { try { $j.p.StandardInput.Close() } catch {}; $j.closed = $true }
  $secs = [int]((Get-Date) - $j.at).TotalSeconds
  if (-not $j.p.HasExited) {
    if ($secs -gt 120) { Stop-AiJob; return '{"ok":true,"state":"timeout"}' }
    return '{"ok":true,"state":"run","secs":' + $secs + '}'
  }
  $out = ''; $err = ''
  try { if ($j.o.Wait(3000)) { $out = [string]$j.o.Result }; if ($j.e.Wait(1000)) { $err = [string]$j.e.Result } } catch {}
  $code = $j.p.ExitCode
  $script:Ai.job = $null
  if ($out.Length -gt 20000) { $out = $out.Substring(0, 20000) }
  $tail = ''
  if ($code -ne 0 -or -not $out.Trim()) {       # why it failed: the end of the program's own message, any e-mail address blanked
    $tail = ($err.Trim() -replace '[\w.+-]+@[\w-]+(\.[\w-]+)+', '***')
    if (-not $tail) { $tail = $out.Trim() }
    if ($tail.Length -gt 400) { $tail = $tail.Substring($tail.Length - 400) }
  }
  return '{"ok":true,"state":"done","code":' + $code + ',"secs":' + $secs + ',"text":"' + (ConvertTo-JsonText $out) + '","err":"' + (ConvertTo-JsonText $tail) + '"}'
}
# a visible console window that runs the vendor's own program (sign-in, install): the person reads and answers it themselves
function Start-AiConsole([string]$line) {
  try { Start-Process -FilePath $env:ComSpec -ArgumentList ('/d /s /c "title Baram Jarvis - AI & ' + $line + ' & echo. & pause"') -WorkingDirectory $AiDir | Out-Null; return $true } catch { return $false }
}

# a shortcut that starts THIS copy of the program without a console window. The file name is "Baram Jarvis" in Korean, built from
# code points because this file stays ASCII. Used for the Desktop (on request) and to keep the one in our own folder right after a move.
function New-JarvisShortcut([string]$dir) {
  try {
    $name = (-join [char[]]@(0xBC14, 0xB78C, 0x20, 0xC790, 0xBE44, 0xC2A4)) + '.lnk'
    $s = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $dir $name))
    $wantArgs = '--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $Root 'server.ps1') + '"'
    if ($s.Arguments -eq $wantArgs -and $s.WorkingDirectory -eq $Root) { return $true }
    $s.TargetPath = Join-Path $env:SystemRoot 'System32\conhost.exe'
    $s.Arguments = $wantArgs
    $s.WorkingDirectory = $Root
    $ico = Join-Path $Root 'app.ico'
    if (Test-Path $ico) { $s.IconLocation = "$ico,0" }
    $s.Save()
    return $true
  } catch { return $false }
}

# ---------- http ----------
$Mime = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'; '.png' = 'image/png'; '.svg' = 'image/svg+xml'; '.txt' = 'text/plain; charset=utf-8'; '.ico' = 'image/x-icon' }
function Send-Bytes($ctx, [byte[]]$bytes, [string]$type, [int]$code = 200) {
  $res = $ctx.Response
  $res.StatusCode = $code
  $res.ContentType = $type
  $res.Headers['Cache-Control'] = 'no-store'
  $res.Headers['X-Content-Type-Options'] = 'nosniff'
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
  $res.Close()
}
function Send-Text($ctx, [string]$text, [int]$code = 200, [string]$type = 'application/json; charset=utf-8') {
  Send-Bytes $ctx ([Text.Encoding]::UTF8.GetBytes($text)) $type $code
}
function Send-File($ctx, [string]$base, [string]$rel) {
  $rel = [Uri]::UnescapeDataString($rel)
  if ($rel -eq '' -or $rel.EndsWith('/')) { $rel += 'index.html' }
  $full = [IO.Path]::GetFullPath((Join-Path $base $rel))
  $baseFull = [IO.Path]::GetFullPath($base).TrimEnd('\') + '\'
  if (-not $full.StartsWith($baseFull, [StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path $full -PathType Leaf)) {
    Send-Text $ctx 'not found' 404 'text/plain; charset=utf-8'; return
  }
  $ext = [IO.Path]::GetExtension($full).ToLowerInvariant()
  if (-not $Mime.ContainsKey($ext)) { Send-Text $ctx 'not found' 404 'text/plain; charset=utf-8'; return }
  Send-Bytes $ctx ([IO.File]::ReadAllBytes($full)) $Mime[$ext]
}

$script:Running = $true
function Handle($ctx) {
  $req = $ctx.Request
  # only this machine's own page may talk to us: fixed Host, and state-changing calls need a custom header (no cross-site form/img can send it)
  if ($req.Url.Authority -ne "localhost:$Port" -and $req.Url.Authority -ne "127.0.0.1:$Port") { Send-Text $ctx 'bad host' 403 'text/plain'; return }
  $path = $req.Url.AbsolutePath
  if ($path.StartsWith('/api/')) {
    if ($req.Headers['X-Jarvis'] -ne '1') { Send-Text $ctx '{"ok":false,"error":"header"}' 403; return }
    switch ($path) {
      '/api/ping' { Send-Text $ctx '{"ok":true}'; return }
      '/api/dock' {
        $q = $req.QueryString
        $script:Dock.on = ($q['on'] -eq '1')
        if ($q['mode'] -eq 'full') { $script:Dock.mode = 'full' } elseif ($q['mode'] -eq 'mini') { $script:Dock.mode = 'mini' }
        $n = 0
        if ([int]::TryParse([string]$q['h'], [ref]$n) -and $n -ge 100 -and $n -le 574) { $script:Dock.h = $n }      # card height the page needs
        if ([int]::TryParse([string]$q['c'], [ref]$n) -and $n -ge 40 -and $n -le 72) { $script:Dock.c = $n }        # chip height the page uses
        $script:Stat.wantJob = ($q['job'] -eq '1')                                                               # page has no job setting: try to read the job sign
        # the page's own measure of the window (outer and inner size); believed only when it matches the real window right now
        $m = @(0, 0, 0, 0); $have = $true; $i = 0
        foreach ($name in 'ow', 'oh', 'iw', 'ih') { $v = 0; if ([int]::TryParse([string]$q[$name], [ref]$v)) { $m[$i] = $v } else { $have = $false }; $i++ }
        if ($have -and [JWin]::Alive($script:Dock.hud)) {
          $r = [JWin]::Rect($script:Dock.hud)
          if ($r -and [Math]::Abs($r[2] - $m[0]) -le 1 -and [Math]::Abs($r[3] - $m[1]) -le 1) {
            $bx = [int][Math]::Round(($m[0] - $m[2]) / 2.0); $tp = $m[1] - $m[3] - $bx
            if ($bx -ge 0 -and $bx -le 24 -and $tp -ge 0 -and $tp -le 90) { $script:Dock.bx = $bx; $script:Dock.top = $tp }
          }
        }
        Update-Dock
        $kk = ([Math]::Round($script:Dock.k, 4)).ToString([Globalization.CultureInfo]::InvariantCulture)
        $more = ''
        $s = $script:Stat
        if ($script:Dock.docked -and ((Get-Date) - $s.ok).TotalSeconds -lt 20) { $more += ',"st":[' + $s.hp + ',' + $s.mp + ',' + $s.xp + '],"job":' + $s.job }
        if ($script:Push) { $more += ',"ask":"' + (ConvertTo-JsonText $script:Push) + '"'; $script:Push = '' }
        Send-Text $ctx ('{"ok":true,"docked":' + $script:Dock.docked.ToString().ToLower() + ',"k":' + $kk + $more + '}'); return
      }
      '/api/ask' {        # put a question into the HUD from outside (same as typing it there); the page picks it up with its next check-in
        if ($req.HttpMethod -ne 'POST') { Send-Text $ctx '{"ok":false}' 405; return }
        $q = Get-Q $req 'q'
        if (-not $q -or $q.Length -gt 80) { Send-Text $ctx '{"ok":false}' 400; return }
        $script:Push = $q
        Send-Text $ctx '{"ok":true}'; return
      }
      '/api/top' {
        if ($script:Dock.docked) { Send-Text $ctx '{"ok":true}'; return }     # while docked the stacking order follows the game
        $on = $req.QueryString['on'] -ne '0'
        $h = Find-Hud 8
        $ok = $false
        if ($h -ne [IntPtr]::Zero) { $ok = [JWin]::Top($h, $on) }
        Send-Text $ctx ('{"ok":' + $ok.ToString().ToLower() + '}'); return
      }
      '/api/show' {
        $h = Find-Hud 1
        if ($h -ne [IntPtr]::Zero) { [JWin]::Show($h) }
        Send-Text $ctx '{"ok":true}'; return
      }
      '/api/update' {
        if ($req.HttpMethod -ne 'POST') { Send-Text $ctx '{"ok":false}' 405; return }
        $r = Sync-Data
        Send-Text $ctx (@{ ok = $true; changed = $r.changed; failed = $r.failed } | ConvertTo-Json -Compress); return
      }
      '/api/search' {
        # opens the user's default browser on a search page; the address is always built here from a fixed site + the encoded words
        if ($req.HttpMethod -ne 'POST') { Send-Text $ctx '{"ok":false}' 405; return }
        $q = Get-Q $req 'q'
        if (-not $q -or $q.Length -gt 80) { Send-Text $ctx '{"ok":false}' 400; return }
        $enc = [Uri]::EscapeDataString($q)
        $url = if ($req.QueryString['engine'] -eq 'google') { "https://www.google.com/search?q=$enc" } else { "https://search.naver.com/search.naver?query=$enc" }
        $ok = $true
        try { Start-Process $url | Out-Null } catch { $ok = $false }
        Send-Text $ctx ('{"ok":' + $ok.ToString().ToLower() + '}'); return
      }
      '/api/ai' {
        $q = $req.QueryString; $op = [string]$q['op']; $p = [string]$q['p']
        if ($op -eq 'status') { Send-Text $ctx ('{"ok":true,"ai":' + (Get-AiJson (Get-AiState ($q['fresh'] -eq '1'))) + '}'); return }
        if ($op -eq 'poll') { $id = 0; [void][int]::TryParse([string]$q['id'], [ref]$id); Send-Text $ctx (Get-AiPoll $id); return }
        if ($req.HttpMethod -ne 'POST') { Send-Text $ctx '{"ok":false}' 405; return }
        if ($op -eq 'cancel') { Stop-AiJob; Send-Text $ctx '{"ok":true}'; return }
        if (@('codex', 'claude') -notcontains $p) { Send-Text $ctx '{"ok":false}' 400; return }
        $exe = (Get-AiState $false)[$p].exe
        if ($op -eq 'ask') {
          $len = [int]$req.ContentLength64
          if ($len -le 0 -or $len -gt 40000) { Send-Text $ctx '{"ok":false}' 400; return }
          $buf = New-Object byte[] $len; $got = 0
          while ($got -lt $len) { $r = $req.InputStream.Read($buf, $got, $len - $got); if ($r -le 0) { break }; $got += $r }
          if ($got -ne $len) { Send-Text $ctx '{"ok":false}' 400; return }
          $id = Start-AiJob $p $buf
          Send-Text $ctx ('{"ok":' + ([bool]$id).ToString().ToLower() + ',"id":' + $id + '}'); return
        }
        $ok = $false
        if ($op -eq 'login' -and $exe) {
          $line = '"' + $exe + '"' + @{ codex = ' login'; claude = ' auth login' }[$p]
          $ok = Start-AiConsole $line
        } elseif ($op -eq 'logout' -and $exe) {
          $r = Wait-AiQuick (Start-AiQuick $exe (@{ codex = 'logout'; claude = 'auth logout' }[$p])) 10000
          $ok = ($r.code -eq 0)
        } elseif ($op -eq 'install') {
          # the official package through Windows' own installer (winget) in a window the person can read; otherwise the vendor's page
          if ($AiWinget[$p] -and (Get-Command winget.exe -ErrorAction SilentlyContinue)) { $ok = Start-AiConsole ('winget install -e --id ' + $AiWinget[$p]) }
          else { try { Start-Process $AiPage[$p] | Out-Null; $ok = $true } catch {} }
        }
        $script:Ai.stateAt = [DateTime]::MinValue
        Send-Text $ctx ('{"ok":' + $ok.ToString().ToLower() + '}'); return
      }
      '/api/shortcut' {   # settings: put a shortcut to this program on the person's Desktop
        if ($req.HttpMethod -ne 'POST') { Send-Text $ctx '{"ok":false}' 405; return }
        $ok = New-JarvisShortcut ([Environment]::GetFolderPath('Desktop'))
        Send-Text $ctx ('{"ok":' + $ok.ToString().ToLower() + '}'); return
      }
      '/api/open' {       # a source link of an AI answer: only a plain web address, opened in the person's own browser
        if ($req.HttpMethod -ne 'POST') { Send-Text $ctx '{"ok":false}' 405; return }
        $u = Get-Q $req 'u'; $uri = $null
        if (-not $u -or $u.Length -gt 600 -or -not [Uri]::TryCreate($u, [UriKind]::Absolute, [ref]$uri) -or ($uri.Scheme -ne 'https' -and $uri.Scheme -ne 'http')) { Send-Text $ctx '{"ok":false}' 400; return }
        $ok = $true
        try { Start-Process $uri.AbsoluteUri | Out-Null } catch { $ok = $false }
        Send-Text $ctx ('{"ok":' + $ok.ToString().ToLower() + '}'); return
      }
      '/api/close' {      # the close button of the docked HUD (it has no title bar): close our window, then stop
        if ($req.HttpMethod -ne 'POST') { Send-Text $ctx '{"ok":false}' 405; return }
        $h = [JWin]::Find($Marker)
        if ($h -ne [IntPtr]::Zero) { [JWin]::Close($h) }
        $script:Running = $false
        Send-Text $ctx '{"ok":true}'; return
      }
      '/api/quit' {
        if ($req.HttpMethod -ne 'POST') { Send-Text $ctx '{"ok":false}' 405; return }
        $script:Running = $false
        Send-Text $ctx '{"ok":true}'; return
      }
      default { Send-Text $ctx '{"ok":false}' 404; return }
    }
  }
  if ($req.HttpMethod -ne 'GET') { Send-Text $ctx 'method' 405 'text/plain'; return }
  if ($path.StartsWith('/data/')) { Send-File $ctx $Data $path.Substring(6) } else { Send-File $ctx $Web $path.TrimStart('/') }
}

$listener = New-Object Net.HttpListener
$listener.Prefixes.Add($Base)
try { $listener.Start() } catch {
  # already running: bring the existing window forward and leave
  try {
    $wc = New-Object Net.WebClient
    $wc.Headers['X-Jarvis'] = '1'
    [void]$wc.DownloadString($Base + 'api/show')
  } catch {}
  exit 0
}

[void](New-JarvisShortcut $Root)      # the shortcut in our own folder follows the folder (copied to another PC, moved)

# first run with no local data yet: fetch it before the window opens
if (-not (Test-Path (Join-Path $Data 'items.json'))) { try { [void](Sync-Data) } catch {} }

if (-not $NoBrowser) {
  $pf86 = ${env:ProgramFiles(x86)}
  $browser = @(
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $pf86 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $pf86 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $browser) { $listener.Stop(); throw 'Chrome or Edge is required.' }
  $profile = Join-Path $env:LOCALAPPDATA 'BaramJarvis\profile'
  if (-not (Test-Path $profile)) { New-Item -ItemType Directory -Force $profile | Out-Null }
  $argv = @(
    "--app=$Base", "--user-data-dir=`"$profile`"", '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', '--force-dark-mode',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--disable-features=Translate,CalculateNativeWinOcclusion', '--window-size=440,720'
  )
  Start-Process -FilePath $browser -ArgumentList $argv | Out-Null
}

$seen = $false; $goneSince = $null; $started = Get-Date; $lastCheck = Get-Date
$task = $listener.GetContextAsync()
while ($script:Running) {
  $wait = 1500; if ($script:Dock.on) { $wait = 100 }       # docked: follow the game window closely
  if ($task.Wait($wait)) {
    $ctx = $task.Result
    $task = $listener.GetContextAsync()
    try { Handle $ctx } catch { try { $ctx.Response.StatusCode = 500; $ctx.Response.Close() } catch {} }
  } else {
    if ($script:Dock.on) { try { Update-Dock } catch {}; try { Update-Stat } catch {} }
    if (-not $NoBrowser -and ((Get-Date) - $lastCheck).TotalMilliseconds -ge 1400) {
      $lastCheck = Get-Date
      if ([JWin]::Find($Marker) -ne [IntPtr]::Zero) { $seen = $true; $goneSince = $null }
      else {
        if (-not $goneSince) { $goneSince = Get-Date }
        if (($seen -and ((Get-Date) - $goneSince).TotalSeconds -ge 4) -or (-not $seen -and ((Get-Date) - $started).TotalSeconds -gt 90)) { $script:Running = $false }
      }
    }
  }
}
try { Stop-AiJob } catch {}
try { $listener.Stop() } catch {}
