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
$News   = 'https://files.soocloud.app/share/e566101a-6b73-466d-b1eb-f12d9acce36a'   # official Discord posts (patch notes, notices, rules) gathered into one JSON file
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
# We take the game's own picture of its window (PrintWindow; when that comes back black, the screen under the game window, only while
# the game itself shows there), look only at a few small rows of the status panel (bottom right) and match the number glyphs by shape.
# 2026-12-27: the glyph shapes are drawn at the size they have on screen, so any window size reads (before, only about 1927 wide did),
# and on windows that are not 16:9 the way the game places its picture is found from the panel itself. Nothing is read from the
# game's memory and no picture is kept or sent anywhere.
# 2026-12-28: a click on the HP / MP numbers switches the panel's numbers to a second, smooth font; that one is read too.
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
public static class JStat {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  const int GW = 8, GH = 10;
  // The number font of the status panel (HP, MP, EXP in green; money and position in cream: the same shapes, measured 2026-12-27
  // on a 1927x1084 game picture): each glyph as its ink points, row by row (a row = one hex number, the leftmost point = the highest bit).
  // M = the "ten thousand" unit sign, E = the "hundred million" unit sign. Several of one character = the same glyph at different
  // places (the game draws the font's pixels 2 or 3 points wide). 6 was not on the picture: it is the 9 turned half round.
  static readonly string[] ShapeT = {
    "0,14,20,1e0,1e0,ff8,ff8,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,ff8,ff8,ff8,1e0,1e0",
    "0,14,20,1f0,1f0,7fc,7fc,3e0f,3e0f,3e0f,3e0f,3e0f,3e0f,3e0f,3e0f,3e0f,3e0f,3e0f,3e0f,7fc,7fc,1f0,1f0",
    "0,14,20,1e0,1e0,ff8,ff8,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,ff8,ff8,1e0,1e0",
    "0,14,20,1e0,1e0,7fc,7fc,7fc,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,7fc,7fc,1e0,1e0",
    "0,13,20,1f0,1f0,7fc,7fc,7fc,1e0f,1e0f,1e0f,1e0f,1e0f,1e0f,1e0f,1e0f,1e0f,1e0f,1e0f,7fc,7fc,1f0,1f0",
    "0,14,20,1e0,1e0,ff8,ff8,ff8,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,3e1f,ff8,ff8,1e0,1e0",
    "1,13,21,1f0,1f0,1f0,7f0,7f0,1ff0,1ff0,1f0,1f0,1f0,1f0,1f0,1f0,1f0,1f0,1f0,7ff,7ff,1ffc,1ffc,1ffc",
    "1,14,20,1e0,1e0,7e0,7e0,7e0,3fe0,3fe0,1e0,1e0,1e0,1e0,1e0,1e0,1e0,1e0,1e0,7ff,7ff,3ffc,3ffc",
    "2,16,20,7f0,7f0,1ffc,1ffc,f87c,f87c,7c,7c,7c,7c,7c,1f0,1f0,780,780,1fff,1fff,1fff,fffc,fffc",
    "2,15,20,7f0,7f0,1ffc,1ffc,783c,783c,3c,3c,3c,3c,3c,1f0,1f0,7c0,7c0,1fff,1fff,1fff,7ffc,7ffc",
    "2,16,20,fe0,fe0,3ff8,3ff8,f078,f078,f078,78,78,78,78,1e0,1e0,1e0,f80,f80,3fff,3fff,fff8,fff8",
    "2,16,20,7e0,7e0,3ffc,3ffc,f87c,f87c,f87c,7c,7c,7c,7c,1e0,1e0,1e0,780,780,3fff,3fff,fffc,fffc",
    "2,16,21,7f0,7f0,7f0,1ffc,1ffc,f87c,f87c,7c,7c,7c,7c,7c,1f0,1f0,780,780,1fff,1fff,fffc,fffc,fffc",
    "2,16,20,fe0,fe0,3ff8,3ff8,3ff8,f078,f078,78,78,78,78,1e0,1e0,1e0,f80,f80,3fff,3fff,fff8,fff8",
    "3,16,21,7ff,7ff,7ff,1fff,1fff,3c,3c,1f0,1f0,7f0,7f0,7f0,1fc,1fc,3c,3c,1ffc,1ffc,fff0,fff0,fff0",
    "4,14,20,1f,1f,7f,7f,7f,1ff,1ff,f9f,f9f,3e1f,3e1f,3fff,3fff,3fff,3fff,3fff,1f,1f,1f,1f",
    "5,16,20,7ff,7ff,7fc,7fc,3e00,3e00,3ff0,3ff0,3ff0,3ffc,3ffc,7c,7c,1fc,1fc,3ff0,3ff0,3ff0,ff80,ff80",
    "5,15,20,7ff,7ff,7fc,7fc,1e00,1e00,1e00,1ff0,1ff0,1ffc,1ffc,3c,3c,3c,1fc,1fc,1ff0,1ff0,7fc0,7fc0",
    "5,16,21,7ff,7ff,7ff,7fc,7fc,3e00,3e00,3fe0,3fe0,3ffc,3ffc,3ffc,7c,7c,1fc,1fc,3fe0,3fe0,ff80,ff80,ff80",
    "5,16,20,fff,fff,ff8,ff8,3e00,3e00,3fe0,3fe0,3fe0,3ff8,3ff8,78,78,1f8,1f8,3fe0,3fe0,3fe0,ff80,ff80",
    "6,13,20,7f,7f,1fc,1fc,1fc,780,780,7fc,7fc,1fff,1fff,1e0f,1e0f,1e0f,1e0f,1e0f,1e7c,1e7c,7f0,7f0",
    "7,14,21,fff,fff,fff,3fff,3fff,1f,1f,78,78,1e0,1e0,1e0,f80,f80,3f80,3f80,3e00,3e00,3e00,3e00,3e00",
    "7,14,21,7ff,7ff,7ff,3fff,3fff,f,f,7c,7c,1f0,1f0,1f0,780,780,3f80,3f80,3e00,3e00,3e00,3e00,3e00",
    "8,16,20,ff8,ff8,3e1f,3e1f,3e7f,3e7f,ff8,ff8,ff8,3fe0,3fe0,f078,f078,f078,f078,f1f8,f1f8,f1f8,3fe0,3fe0",
    "8,16,20,7fc,7fc,3e1f,3e1f,3e7f,3e7f,7fc,7fc,7fc,3fe0,3fe0,f87c,f87c,f87c,f87c,f9fc,f9fc,f9fc,3fe0,3fe0",
    "8,16,20,7fc,7fc,1e0f,1e0f,1e0f,1e7f,1e7f,7fc,7fc,1ff0,1ff0,f87c,f87c,f87c,f87c,f87c,f9fc,f9fc,1ff0,1ff0",
    "9,13,20,1fc,1fc,7cf,7cf,1e0f,1e0f,1e0f,1e0f,1e0f,1fff,1fff,7fc,7fc,3c,3c,7f0,7f0,7f0,1fc0,1fc0",
    "E,16,21,3e07,3e07,3e07,c19f,c19f,c19f,c19f,3e07,3e07,0,0,0,ffff,ffff,ffff,ffff,1f,1f,1f,1f,1f",
    "M,16,20,ffcc,ffcc,f9cf,f9cf,f9cf,f9cf,ffcc,ffcc,ffcc,0,0,f800,f800,f800,f800,ffff,ffff,ffff,ffff,ffff",
    "M,16,20,ffcc,ffcc,f9cf,f9cf,f9cf,f9cf,f9cf,ffcc,ffcc,0,0,f800,f800,f800,f800,f800,ffff,ffff,ffff,ffff",
    "M,16,21,ff98,ff98,ff98,f19f,f19f,f19f,f19f,ff98,ff98,0,0,0,f000,f000,f000,f000,ffff,ffff,ffff,ffff,ffff"
  };

  // ---- the picture as plain numbers (reading pixels one by one from the Bitmap is slow) ----
  public sealed class Pix {
    public readonly int W, H; readonly int[] a;
    public Pix(Bitmap b) {
      W = b.Width; H = b.Height; a = new int[W * H];
      BitmapData d = b.LockBits(new Rectangle(0, 0, W, H), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
      try { for (int y = 0; y < H; y++) Marshal.Copy(new IntPtr(d.Scan0.ToInt64() + (long)y * d.Stride), a, y * W, W); }
      finally { b.UnlockBits(d); }
    }
    public int R(int x, int y) { return (a[y * W + x] >> 16) & 255; }
    public int G(int x, int y) { return (a[y * W + x] >> 8) & 255; }
    public int B(int x, int y) { return a[y * W + x] & 255; }
    public double Lum(int x, int y) { int c = a[y * W + x]; return 0.299 * ((c >> 16) & 255) + 0.587 * ((c >> 8) & 255) + 0.114 * (c & 255); }
    // the green of the HP / MP / EXP digits (light at the top, dark at the bottom row; the bars behind are red, blue and brown)
    public bool Green(int x, int y) { int c = a[y * W + x], r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255; return g >= 40 && g > r + 8 && g > b + 16; }
    // the cream of the money / position digits (not the lighter brown of the panel's frame lines)
    public bool Cream(int x, int y) { int c = a[y * W + x], r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255; return r >= 185 && g >= 140 && b >= 60 && r > b + 60; }
    // the gold of the labels on page 2 of the status window
    public bool Gold(int x, int y) { int c = a[y * W + x], r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255; return r > 200 && g > 170 && r - b > 60; }
    // the white letters of the map name
    public bool White(int x, int y) { int c = a[y * W + x], r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255; int hi = Math.Max(r, Math.Max(g, b)), lo = Math.Min(r, Math.Min(g, b)); return lo > 185 && hi - lo < 40; }
    // share of nearly black points in a box (every 3rd point)
    public double Black(int x0, int y0, int w, int h) {
      long n = 0, k = 0;
      for (int y = Math.Max(0, y0); y < Math.Min(H, y0 + h); y += 3) for (int x = Math.Max(0, x0); x < Math.Min(W, x0 + w); x += 3) { n++; int c = a[y * W + x]; if (((c >> 16) & 255) + ((c >> 8) & 255) + (c & 255) < 24) k++; }
      return n == 0 ? 1 : (double)k / n;
    }
  }
  static int Rnd(double v) { return (int)Math.Round(v, MidpointRounding.AwayFromZero); }

  // ---- where things are on the game picture ----
  // The places below were measured on a 1927x1084 game picture (16:9). When the window has another shape the game keeps its
  // picture 16:9 and puts bars around it (seen on the Mac version, 2026-12-22), so that is the first guess; the other ways stay
  // as fall-backs, kept only when the status panel reads cleanly with them (as the Mac version does):
  //   0 corner: same ratio both ways (the smaller one), stuck to the nearest corner   1 the same with the larger ratio
  //   2 the same with a ratio between the two (LayM: 0 = width ratio, 1 = height ratio)   3 centred with bars   4 each side stretched
  // LayK = the way that read the status panel (-1 not known yet: then 3).
  public static int LayK = -1; public static double LayM = 0;
  public static void Forget() { LayK = -1; LayM = 0; okW = okH = -1; scanAt = DateTime.MinValue; }
  const double RW = 1927.0, RH = 1084.0;
  // a box of the 1927x1084 picture -> {x, y, w, h, k, ky} in a W x H picture (right/bottom: which corner the box is stuck to)
  public static double[] Map(int kind, double m, double W, double H, double x, double y, double w, double h, bool right, bool bottom) {
    if (kind == 4) { double k = W / RW, ky = H / RH; return new double[] { x * k, y * ky, w * k, h * ky, k, ky }; }
    if (kind == 3) { double s = Math.Min(W / RW, H / RH); return new double[] { (W - RW * s) / 2 + x * s, (H - RH * s) / 2 + y * s, w * s, h * s, s, s }; }
    double a = W / RW, b = H / RH, t = kind == 1 ? Math.Max(a, b) : kind == 2 ? Math.Exp(Math.Log(a) * (1 - m) + Math.Log(b) * m) : Math.Min(a, b);
    return new double[] { right ? W - (RW - x) * t : x * t, bottom ? H - (RH - y) * t : y * t, w * t, h * t, t, t };
  }
  public static double[] MapNow(double W, double H, double x, double y, double w, double h, bool right, bool bottom) {
    return Map(LayK < 0 ? 3 : LayK, LayM, W, H, x, y, w, h, right, bottom);
  }
  // the top middle of the play field (the map name, the arrow): x 734 on the 1927 picture, or for the corner ways the middle
  // of what is left of the right-hand panel. -> {x, y, k}
  public static double[] FieldTop(double W, double H, double y) {
    int kind = LayK < 0 ? 3 : LayK;
    if (kind == 3 || kind == 4) { double[] r = Map(kind, LayM, W, H, 734, y, 0, 0, false, false); return new double[] { r[0], r[1], r[4] }; }
    double[] q = Map(kind, LayM, W, H, 1468, y, 0, 0, true, false);
    return new double[] { q[0] / 2, q[1], q[4] };
  }
  public static string LayName(int kind, double m) {
    switch (kind) { case 0: return "corner"; case 1: return "cornerMax"; case 2: return "match:" + m.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture); case 4: return "stretch"; default: return "center"; }
  }

  // ---- the game's own picture of its window ----
  // What the last Read saw, for the page to show when nothing could be read: "code,width,height[,layout]"
  //   0 read   1 no picture   2 picture only black   3 picture, but the status panel numbers were not found
  public static string Diag = "1,0,0";
  static Bitmap Shot(IntPtr h, out int why) {
    why = 1;
    if (IsIconic(h)) return null;
    RECT r; if (!GetClientRect(h, out r) || r.R < 320 || r.B < 180) return null;
    Bitmap b = new Bitmap(r.R, r.B, PixelFormat.Format32bppArgb);
    bool ok;
    using (Graphics g = Graphics.FromImage(b)) { IntPtr dc = g.GetHdc(); ok = PrintWindow(h, dc, 3); g.ReleaseHdc(dc); }
    if (!ok) { b.Dispose(); b = null; }
    if (b != null && !AllBlack(b)) { why = 0; return b; }
    // The game's own picture can come back black on some PCs and screen modes. Then take the picture off the screen instead,
    // but only while the game itself is what shows at the bottom of its right-hand panel (not another window over it).
    POINT o = new POINT(); ClientToScreen(h, ref o);
    double[] q = MapNow(r.R, r.B, 1668, 900, 232, 110, true, true);
    POINT c = new POINT(); c.X = o.X + Rnd(q[0] + q[2] / 2); c.Y = o.Y + Rnd(q[1] + q[3] / 2);
    IntPtr top = WindowFromPoint(c);
    if (top == h || GetAncestor(top, 2) == h) {
      Bitmap s = new Bitmap(r.R, r.B, PixelFormat.Format32bppArgb);
      try { using (Graphics g = Graphics.FromImage(s)) g.CopyFromScreen(o.X, o.Y, 0, 0, new Size(r.R, r.B)); }
      catch (Exception) { s.Dispose(); s = null; }
      if (s != null && !AllBlack(s)) { if (b != null) b.Dispose(); why = 0; return s; }
      if (s != null) s.Dispose();
    }
    if (b != null) { b.Dispose(); why = 2; }
    return null;
  }
  // nearly every point of the bottom-right quarter is black (the status panel is never black)
  static bool AllBlack(Bitmap b) {
    int w = b.Width / 4, h = b.Height / 4;
    using (Bitmap part = b.Clone(new Rectangle(b.Width - w, b.Height - h, w, h), PixelFormat.Format32bppArgb)) return new Pix(part).Black(0, 0, w, h) > 0.985;
  }

  // ---- the three number rows of the status panel (bottom right): HP, MP, EXP ----
  static double Dist(string a, string b) { int s = 0; for (int i = 0; i < GW * GH; i++) s += Math.Abs(a[i] - b[i]); return s / (9.0 * GW * GH); }
  sealed class Shape { public char Ch; public int W, H; public bool[] M; }
  static Shape[] shapes;
  static Shape[] Shapes() {
    if (shapes != null) return shapes;
    List<Shape> o = new List<Shape>();
    foreach (string s in ShapeT) {
      string[] f = s.Split(',');
      Shape q = new Shape(); q.Ch = f[0][0]; q.W = int.Parse(f[1]); q.H = int.Parse(f[2]); q.M = new bool[q.W * q.H];
      for (int y = 0; y < q.H; y++) { int v = Convert.ToInt32(f[3 + y], 16); for (int x = 0; x < q.W; x++) q.M[y * q.W + x] = ((v >> (q.W - 1 - x)) & 1) != 0; }
      o.Add(q);
    }
    shapes = o.ToArray(); return shapes;
  }
  // points within r of an ink point
  static bool[] Grow(bool[] a, int w, int h, int r) {
    bool[] t = new bool[a.Length], o = new bool[a.Length];
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) { bool v = false; for (int d = -r; d <= r && !v; d++) { int xx = x + d; v = xx >= 0 && xx < w && a[y * w + xx]; } t[y * w + x] = v; }
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) { bool v = false; for (int d = -r; d <= r && !v; d++) { int yy = y + d; v = yy >= 0 && yy < h && t[yy * w + x]; } o[y * w + x] = v; }
    return o;
  }
  // how far a glyph is from each shape. The shape is drawn at the glyph's own size, each point taking the shape point under it
  // (as the game draws its font: its pixels land 1, 2 or 3 points wide), at 3 x 3 small shifts; the closest of these counts:
  // points that differ / ink points of both (0 = the same). A second count forgives points with a match within r points; it must be
  // near 0 too. Measured 2026-12-27 on the panel drawn at 18 window sizes (0.5 to 2 times 1927 wide) three ways (sharp, smooth,
  // smoother): no glyph was taken for another with these limits, one in 1566 was left unread.
  public static double MatchMax = 0.30, MatchGap = 0.04, MatchTol = 0.03;
  static readonly double[] Shift = { 0.2, 0.5, 0.8 };
  static char Match(bool[] m, int mw, int xs, int ys, int gw, int gh, double k, bool digits, out double d0, out double d1, out char c1) {
    int n = gw * gh, r = k < 1.6 ? 1 : k < 2.6 ? 2 : 3, np = 0;
    bool[] P = new bool[n], T = new bool[n];
    for (int y = 0; y < gh; y++) for (int x = 0; x < gw; x++) if (m[(ys + y) * mw + xs + x]) { P[y * gw + x] = true; np++; }
    bool[] Pg = Grow(P, gw, gh, r);
    string chars = "0123456789ME"; double[] best = new double[chars.Length], tol = new double[chars.Length];
    for (int i = 0; i < best.Length; i++) { best[i] = 9; tol[i] = 9; }
    int[] sx = new int[gw], sy = new int[gh];
    foreach (Shape s in Shapes()) {
      if (digits && (s.Ch == 'M' || s.Ch == 'E')) continue;
      int ci = chars.IndexOf(s.Ch);
      foreach (double dy in Shift) {
        for (int y = 0; y < gh; y++) sy[y] = Math.Min(s.H - 1, (int)((y + dy) * s.H / gh)) * s.W;
        foreach (double dx in Shift) {
          for (int x = 0; x < gw; x++) sx[x] = Math.Min(s.W - 1, (int)((x + dx) * s.W / gw));
          int nt = 0, miss = 0;
          for (int y = 0; y < gh; y++) for (int x = 0; x < gw; x++) { bool v = s.M[sy[y] + sx[x]]; T[y * gw + x] = v; if (v) nt++; if (v != P[y * gw + x]) miss++; }
          double d = (double)miss / Math.Max(1, np + nt);
          if (d < best[ci]) best[ci] = d;
          if (dx == 0.5 && dy == 0.5) {
            bool[] Tg = Grow(T, gw, gh, r); int far = 0;
            for (int i = 0; i < n; i++) if ((P[i] && !Tg[i]) || (T[i] && !Pg[i])) far++;
            double f = (double)far / Math.Max(1, np + nt);
            if (f < tol[ci]) tol[ci] = f;
          }
        }
      }
    }
    d0 = 9; d1 = 9; char c0 = '?'; c1 = '?'; int i0 = -1;
    for (int i = 0; i < best.Length; i++) {
      if (best[i] < d0) { d1 = d0; c1 = c0; d0 = best[i]; c0 = chars[i]; i0 = i; } else if (best[i] < d1) { d1 = best[i]; c1 = chars[i]; }
    }
    return i0 >= 0 && d0 <= MatchMax && d1 - d0 >= MatchGap && tol[i0] <= MatchTol ? c0 : '?';
  }
  sealed class Piece { public int X, Y, W, H; public char Ch, C1; public double D0, D1; }
  // how many empty columns still count as the inside of one glyph, per unit of k (on a 1927 picture the gaps between glyphs are
  // 5 to 9 columns and no glyph has an empty column inside, 2026-12-27)
  public static double Gap = 1.5;
  // the glyphs of one row (x0, y0, w, h in picture points; k = picture size, 1 = 1927 wide)
  static List<Piece> Pieces(Pix p, int x0, int y0, int w, int h, double k, bool cream) {
    List<Piece> o = new List<Piece>();
    if (x0 < 0 || y0 < 0 || w <= 0 || h <= 0 || x0 + w > p.W || y0 + h > p.H) return o;
    bool[] m = new bool[w * h]; int[] col = new int[w];
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) if (cream ? p.Cream(x0 + x, y0 + y) : p.Green(x0 + x, y0 + y)) { m[y * w + x] = true; col[x]++; }
    int gap = Math.Max(1, Rnd(Gap * k)), minInk = Math.Max(6, (int)(14 * k * k)), minH = Math.Max(5, (int)(9 * k));
    int s = -1, last = -1;
    for (int x = 0; x <= w; x++) {
      bool on = x < w && col[x] > 0;
      if (on) { if (s < 0) s = x; last = x; }
      if (s >= 0 && (x == w || (!on && x - last > gap))) {
        int ya = h, yb = -1, ink = 0;
        for (int y = 0; y < h; y++) for (int xx = s; xx <= last; xx++) if (m[y * w + xx]) { ink++; if (y < ya) ya = y; if (y > yb) yb = y; }
        if (ink >= minInk && yb - ya + 1 >= minH) {
          int gw = last - s + 1, gh = yb - ya + 1;
          Piece q = new Piece(); q.X = x0 + s; q.Y = y0 + ya; q.W = gw; q.H = gh;
          q.Ch = Match(m, w, s, ya, gw, gh, k, cream, out q.D0, out q.D1, out q.C1);
          o.Add(q);
        }
        s = -1;
      }
    }
    return o;
  }
  static string Text(List<Piece> ps) { StringBuilder b = new StringBuilder(); foreach (Piece q in ps) b.Append(q.Ch); return b.ToString(); }
  public static StringBuilder Dbg = null;     // test only: each glyph's best and second-best shape
  static void Note(List<Piece> ps) {
    if (Dbg == null) return;
    foreach (Piece q in ps) Dbg.Append(' ').Append(q.Ch).Append(q.D0.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture)).Append(q.C1).Append(q.D1.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture));
    Dbg.Append(" |");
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
  // ---- the second number font (2026-12-28) ----
  // A click on the HP / MP numbers switches every number of the panel to a smaller, smooth font (pale cream letters with soft
  // edges, drawn over the bars); another click switches back. Measured on a 1927 wide picture: the digits stand in even steps of
  // 10.67 units (a unit sign takes two steps), right-aligned at x 1893.6, 17 units high (the unit signs 19). Neighbouring glyphs
  // touch, so a row is not cut at empty columns: the shapes are laid along the row instead, the cheapest way to cover all its ink.
  // Each shape: its width at 1927, then 20 rows of that many points, each how much cream it holds (hex, 0 none to f all).
  const int BH = 20;
  static readonly string[] ShapeB = {
    "0,10,0039aaa8210159aaa84118721113973b910003b93b910003b93b910002b93b910002b93b900002b93b900002b93b900002b93b910003b93b910003b93b900003b93b900003b93b910002b91676666675005efffb30002666641000000000000000110000",
    "1,4,28c4acc47bd507d407d406d407d507d407d507d507d507d507d507d407d407d50252111011100111",
    "2,9,0399a9611159999731871111484b800015a6b800014a64300014a60000015951100178411112475101117b400013676200005c611110775310110b80000121b80000011ba6555553beeeeeed6455556552000001101000001101",
    "3,10,0149aaa711137bbbb9524a722225a75c800004c95c800004c925300004c900001225a700016aa841000159985200000114a700000004c901000004c938500004c95c800004c95c800003c93776666785017efffb20003666641100000000010000000000",
    "4,10,000014ab3000005cdb2000007ffb3000007ffb30003877bb30005d719b30005d719b301369419b303a82119b303b91019b303ba212ac403bdaaadda628bbbbdec7012223ac510000009b300000019b300000004510000000111100000011110000001111",
    "5,10,17999999963bdbaaaaa62ba21111103b910000003b910000002b910000002ba32221002bdbbbb8202bdaaaa9632ba21113b915400003ca00000003ca00000003b902200003b929700003b91676666685005efffb30002666651000000000000001100000",
    "6,10,0039aa97200159aaa84128821113963b910001653b910110003b921000003ba43221002acaaaa8202ab98997522a921113a83b910003b93b910003b93b910003b93b910003b93b910003b91676566675005deeeb30002566651000011101110001110000",
    "7,10,6999999995adcbaabcd89b521126c8ab301114c8ab301114c834211115c800111235a70000038842000004b920000004b92000025774100004ba20000004ba20000004ba20000004ba20000004ba20000004ba3000000144100000000000000000000000",
    "8,10,0038999720014999984118721113963b910003b93b900002b93b900002b929822213971359aaa841145888875229811113973b900003b93b910002b93b910002b92b910002b92b900002b91676555675005deeeb30002555641000000000000000000000",
    "9,10,00399997200159a9a84119821113973ba10003b93b900003b93b900003b92b900003b93b900003b917744446b8005ccccdd800277778d900000003b900000002b902100003b929700002b91675555675005deeeb30002556651000000000000000000000",
    "M,19,3899999aaa8300493003bcaaaaaacc4005d5003b92111128c4005d5003c80000007c5006e6003c80000007c4006e5003b80000007c4006eb883b80000007c4006edcc3b80000007c4006d8333ba4444449c4005d5003bdccccccdc4005d500157777777762006d600000000000000006e600000000000000006e600101310000000004a400105b500000000002000106e600000000000000006e600000000000000006eb88888888888300005ccccccccccccc5000013344444443333100",
    "E,18,0038999998420005830147888888420006a21772100002860007a23aa2000002bb656bc43aa2000005beeeeec33aa2000005bb655ac32883211115a80007b30259aaaaa9520007c30027888887100007b31000000333220007b31000000222220003510000011000001100100028999999999999831039aaaaaaaaaaacc41001222112222218c40000000000000007c40000000000000008c40000000000000007c40000000001110007a3000000000111000131"
  };
  sealed class BShape { public char Ch; public int W; public double[] A; public double Ext; }
  static BShape[] bShapes;
  static BShape[] BShapes() {
    if (bShapes != null) return bShapes;
    List<BShape> o = new List<BShape>();
    foreach (string s in ShapeB) {
      string[] f = s.Split(',');
      BShape q = new BShape(); q.Ch = f[0][0]; q.W = int.Parse(f[1]); q.A = new double[q.W * BH];
      for (int i = 0; i < q.A.Length; i++) q.A[i] = Convert.ToInt32(f[2].Substring(i, 1), 16) / 15.0;
      q.Ext = Ext(q.A, q.W, BH, 0, q.W);
      o.Add(q);
    }
    bShapes = o.ToArray(); return bShapes;
  }
  // how much of the letters' cream a point holds (0 none, 1 all; at their edges the letters are mixed with what is behind them).
  // Behind them are red, black, blue and brown: the blue part tells the cream from red, black and brown, and red less blue tells
  // it from the blues.
  static double Al(Pix p, int x, int y) {
    int r = p.R(x, y), b = p.B(x, y);
    double a = Math.Min((b - 10) / 156.0, (r - b + 70) / 146.0);
    return a < 0 ? 0 : a > 1 ? 1 : a;
  }
  static double Median(double[] v, int n) {
    if (n <= 0) return 0;
    double[] c = new double[n]; Array.Copy(v, c, n); Array.Sort(c);
    return n % 2 == 1 ? c[n / 2] : 0.5 * (c[n / 2 - 1] + c[n / 2]);
  }
  // a shape drawn at w x h points, moved sx points across (a fraction): each point the mean of the shape under it
  static double[] Fit(double[] s, int sw, int sh, int w, int h, double sx) {
    double[] o = new double[w * h];
    for (int y = 0; y < h; y++) {
      double ya = (double)y * sh / h, yb = (double)(y + 1) * sh / h;
      for (int x = 0; x < w; x++) {
        double xa = (x - sx) * sw / w, xb = (x + 1 - sx) * sw / w, sum = 0;
        for (int yy = (int)ya; yy < yb && yy < sh; yy++) {
          double fy = Math.Min(yb, yy + 1) - Math.Max(ya, yy);
          for (int xx = (int)Math.Floor(xa); xx < xb; xx++) if (xx >= 0 && xx < sw) sum += s[yy * sw + xx] * fy * (Math.Min(xb, xx + 1) - Math.Max(xa, xx));
        }
        o[y * w + x] = sum * w * h / ((double)sw * sh);
      }
    }
    return o;
  }
  // the width of the ink in columns x0..x1-1 of a map: the columns holding at least 30 percent of the fullest one
  static double Ext(double[] a, int w, int h, int x0, int x1) {
    double mx = 0; double[] c = new double[Math.Max(0, x1 - x0)];
    for (int x = x0; x < x1; x++) { double s = 0; if (x >= 0 && x < w) for (int y = 0; y < h; y++) s += a[y * w + x]; c[x - x0] = s; if (s > mx) mx = s; }
    int l = -1, r = -1;
    for (int i = 0; i < c.Length; i++) if (c[i] >= 0.3 * mx && mx > 0) { if (l < 0) l = i; r = i; }
    return l < 0 ? 0 : r - l + 1;
  }
  // points that differ between the map (rows y0.., columns wx0..wx1-1) and a shape whose left edge is at column sx
  static double Cost(double[] a, int w, int h, int wx0, int wx1, int y0, double[] s, int sx, int sw, int sh, out double both) {
    double c = 0, t = 0;
    for (int y = 0; y < sh; y++) {
      int yy = y0 + y; bool inside = yy >= 0 && yy < h;
      for (int x = wx0; x < wx1; x++) {
        double va = inside && x >= 0 && x < w ? a[yy * w + x] : 0;
        double vs = x >= sx && x < sx + sw ? s[y * sw + x - sx] : 0;
        c += Math.Abs(va - vs); t += va + vs;
      }
    }
    both = t; return c;
  }
  public static StringBuilder DbgB = null;
  public static double[] LastMap; public static int LastW, LastH, LastTop; public static List<int[]> LastGl; public static List<int> LastWidths;
  // the same over exactly the shape's columns (left edge x0, top row y0)
  static double CostAt(double[] a, int w, int h, int x0, int y0, double[] s, int sw, int sh, double limit) {
    double c = 0;
    for (int y = 0; y < sh; y++) {
      int yy = y0 + y, rs = y * sw;
      if (yy < 0 || yy >= h) { for (int x = 0; x < sw; x++) c += s[rs + x]; }
      else { int ra = yy * w + x0; for (int x = 0; x < sw; x++) { double d = a[ra + x] - s[rs + x]; c += d < 0 ? -d : d; } }
      if (c > limit) return c;
    }
    return c;
  }
  public sealed class BRow { public string Text = "", Raw = "", Why = ""; public int Left, Right, Top = -1; public double Worst = 9, Gap = -9, Kx, After; public bool Clean; }
  // largest distance of a glyph from its shape (points that differ / ink of both), and the least lead of that shape over every other
  public static double MatchMaxB = 0.30, MatchGapB = 0.03;
  static readonly double[] Sub = { -0.33, 0, 0.33 };
  // what a glyph costs by itself (per unit of height): so that one glyph is not read as two
  public static double GlyphCost = 2.0;
  // the most cream a point after the last glyph may hold
  public static double AfterMax = 0.5;
  // One row in the second font. x0, y0, w, h: the box in picture points; kx, ky: the picture's scale across and down (1 = 1927 wide);
  // right: where the text should end (x 1893.5 on the 1927 picture); pos: the position row (two 4-digit numbers) instead of a value.
  // Text is "" unless the row reads cleanly: every glyph close to its shape and clearly closer than to any other, the glyphs in their
  // even steps (a unit sign two steps; in the position row one wide gap between the numbers), the last one ending where the text
  // should, the text wholly inside the box.
  // the readings of one picture, by box (a search of the ways of placing asks for nearly the same boxes many times)
  static Pix bCacheP; static Dictionary<string, BRow> bCache = new Dictionary<string, BRow>();
  static BRow RowB(Pix p, int x0, int y0, int w, int h, double kx, double ky, double right, int kind) {
    if (bCacheP != p) { bCacheP = p; bCache.Clear(); }
    string key = x0 + "," + y0 + "," + w + "," + h + "," + kind + "," + Rnd(kx * 1000) + "," + Rnd(ky * 1000) + "," + Rnd(right * 10);
    BRow got;
    if (DbgB == null && bCache.TryGetValue(key, out got)) return got;
    got = RowB1(p, x0, y0, w, h, kx, ky, right, kind);
    if (bCache.Count > 400) bCache.Clear();
    bCache[key] = got;
    return got;
  }
  static BRow RowB1(Pix p, int x0, int y0, int w, int h, double kx, double ky, double right, int kind) {
    bool pos = kind == 3;
    BRow res = new BRow();
    if (x0 < 0 || y0 < 0 || w < 8 || h < 8 || x0 + w > p.W || y0 + h > p.H) return res;
    // a few points more on the right: so that a box placed too far left does not read the start of a number as all of it
    w = Math.Min(p.W - x0, w + Math.Max(3, Rnd(7 * kx)));
    // the cream, less what each row holds anyway (the bars' bands, the brown's grain)
    double[] a = new double[w * h], line = new double[w];
    for (int y = 0; y < h; y++) {
      for (int x = 0; x < w; x++) line[x] = Al(p, x0 + x, y0 + y);
      double m = Median(line, w);
      for (int x = 0; x < w; x++) a[y * w + x] = Math.Max(0, line[x] - m);
    }
    // the text: the rows with at least 40 percent of the most ink; then each column less what it holds above and below the text
    // (the panel's frame lines)
    double[] rs = new double[h]; double mx = 0;
    for (int y = 0; y < h; y++) { double s = 0; for (int x = 0; x < w; x++) s += a[y * w + x]; rs[y] = s; if (s > mx) mx = s; }
    if (mx < 4 * kx) { res.Why = "no ink"; return res; }
    int t0 = -1, t1 = -1;
    for (int y = 0; y < h; y++) if (rs[y] >= 0.4 * mx) { if (t0 < 0) t0 = y; t1 = y; }
    if (t1 - t0 + 1 < 13 * ky - 1 || t1 - t0 + 1 > 21 * ky + 2) { res.Why = "height"; return res; }
    if (t0 < 1 || t0 + Rnd(17 * ky) > h - 1) { res.Why = "cut"; return res; }
    List<int> other = new List<int>();
    for (int y = 0; y < h; y++) if (y < t0 - 1 || y > t1 + 1) other.Add(y);
    if (other.Count >= 3) {
      double[] cv = new double[other.Count];
      for (int x = 0; x < w; x++) {
        for (int i = 0; i < other.Count; i++) cv[i] = a[other[i] * w + x];
        double m = Median(cv, cv.Length);
        if (m > 0) for (int y = 0; y < h; y++) a[y * w + x] = Math.Max(0, a[y * w + x] - m);
      }
    }
    res.Top = t0;
    // what is behind the text tells the rows apart (all of them have the same letters): the HP bar is red (or black where it is
    // empty), the MP bar blue (dark blue where empty), the rest of the panel brown
    {
      List<int> br = new List<int>(), bg = new List<int>(), bb = new List<int>();
      for (int y = t0; y <= t1; y++) for (int x = 0; x < w; x += 2) if (Al(p, x0 + x, y0 + y) < 0.1) { br.Add(p.R(x0 + x, y0 + y)); bg.Add(p.G(x0 + x, y0 + y)); bb.Add(p.B(x0 + x, y0 + y)); }
      if (br.Count < 10) { res.Why = "no ground"; return res; }
      br.Sort(); bg.Sort(); bb.Sort();
      int R = br[br.Count / 2], G = bg[bg.Count / 2], B = bb[bb.Count / 2];
      bool red = (R >= 40 && G <= 0.45 * R && B <= 0.3 * R) || R + G + B < 60, blue = B >= R + 15, brown = R >= 40 && G >= 0.3 * R && G <= 0.8 * R && B < 0.5 * R;
      if (kind == 0 ? !red : kind == 1 ? !blue : !brown) { res.Why = "ground " + R + "," + G + "," + B; return res; }
    }
    // on a picture larger than 1927 wide the map is first brought down to that size (the shapes were measured there)
    double sx = Math.Max(1, kx), sy = Math.Max(1, ky);
    if (sx > 1 || sy > 1) {
      int w2 = Math.Max(8, Rnd(w / sx)), h2 = Math.Max(8, Rnd(h / sy));
      a = Fit(a, w, h, w2, h2, 0); sx = (double)w / w2; sy = (double)h / h2; w = w2; h = h2;
      kx /= sx; ky /= sy; t0 = Math.Max(0, Rnd(t0 / sy));
    }
    int th = Math.Max(6, Rnd(BH * ky));
    double[] cs = new double[w];
    for (int x = 0; x < w; x++) { double s = 0; for (int y = Math.Max(0, t0 - 2); y < Math.Min(h, t0 + th + 2); y++) s += a[y * w + x]; cs[x] = s; }
    // glyphs are laid only up to the expected end (past it the panel's frame and the bars' ends hold a little cream)
    int rEnd = Math.Min(w - 1, Rnd((right - x0) / sx - 0.5));
    int c0 = -1, c1 = -1;
    for (int x = 0; x <= rEnd; x++) if (cs[x] >= 0.5) { if (c0 < 0) c0 = x; c1 = x; }
    if (c0 < 0) { res.Why = "no ink"; return res; }
    c0 = Math.Max(0, c0 - 1); c1 = Math.Min(w - 1, c1 + 1);
    int n = c1 - c0 + 1;
    // the shapes at this size (each also a point narrower and wider, and a third of a point either way)
    BShape[] sh = BShapes();
    List<double[]> fs = new List<double[]>(); List<int> fw = new List<int>(), fc = new List<int>();
    for (int i = 0; i < sh.Length; i++) {
      int bw = Math.Max(2, Rnd(sh[i].W * kx));
      for (int d = -1; d <= 1; d++) {
        int ww = bw + d; if (ww < 2) continue;
        foreach (double s3 in Sub) { fs.Add(Fit(sh[i].A, sh[i].W, BH, ww, th, s3)); fw.Add(ww); fc.Add(i); }
      }
    }
    // the shapes' top row: where the rows' ink lines up best with the digits' rows (near the first row of the text)
    double[] prof = new double[th];
    for (int v = 0; v < fs.Count; v++) if (sh[fc[v]].Ch != 'M' && sh[fc[v]].Ch != 'E') for (int y = 0; y < th; y++) for (int x = 0; x < fw[v]; x++) prof[y] += fs[v][y * fw[v] + x];
    int top = t0; double bestC = -1;
    for (int o = t0 - 3; o <= t0 + 3; o++) {
      double c = 0;
      for (int y = 0; y < th; y++) { int yy = o + y; if (yy < 0 || yy >= h) continue; double r = 0; for (int x = c0; x <= c1; x++) r += a[yy * w + x]; c += r * prof[y]; }
      if (c > bestC) { bestC = c; top = o; }
    }
    // the cheapest cover of columns c0..c1: a column left out costs its ink, a shape the points that differ under it and a little more
    double[] best = new double[n + 1]; int[] from = new int[n + 1], what = new int[n + 1];
    for (int i = 1; i <= n; i++) best[i] = double.MaxValue;
    double gc = GlyphCost * ky;
    for (int x = 0; x < n; x++) {
      if (best[x] == double.MaxValue) continue;
      double sk = best[x] + cs[c0 + x];
      if (sk < best[x + 1]) { best[x + 1] = sk; from[x + 1] = x; what[x + 1] = -1; }
      for (int v = 0; v < fs.Count; v++) {
        int ww = fw[v]; if (x + ww > n) continue;
        double lim = best[x + ww] - best[x] - gc; if (lim <= 0) continue;
        double c = best[x] + gc + CostAt(a, w, h, c0 + x, top, fs[v], ww, th, lim);
        if (c < best[x + ww]) { best[x + ww] = c; from[x + ww] = x; what[x + ww] = v; }
      }
    }
    List<int[]> gl = new List<int[]>();     // {left column, shape}
    bool clean = true; double run = 0;
    for (int e = n; e > 0; ) {
      int f = from[e];
      if (what[e] >= 0) { gl.Add(new int[] { c0 + f, what[e] }); run = 0; }
      else if (gl.Count > 0 && cs[c0 + f] >= 1.5 * ky) { run += cs[c0 + f]; if (run >= 8 * ky) clean = false; }   // a glyph's ink left out (before the last glyph)
      e = f;
    }
    gl.Reverse();
    // a last 1 closer than three quarters of a step to the glyph before it is the end of the bar behind (the MP bar's end has a
    // light edge there), not a digit; without it the number must still end where it should
    if (gl.Count >= 2 && sh[fc[gl[gl.Count - 1][1]]].Ch == '1') {
      int[] g1 = gl[gl.Count - 1], g0 = gl[gl.Count - 2];
      double l0 = g0[0] - (sh[fc[g0[1]]].Ch == '1' ? 3.5 * kx : 0), l1 = g1[0] - 3.5 * kx;
      bool unit0 = sh[fc[g0[1]]].Ch == 'M' || sh[fc[g0[1]]].Ch == 'E';
      if ((l1 - l0) / (10.667 * kx) < (unit0 ? 1.5 : 0.75)) gl.RemoveAt(gl.Count - 1);
    }
    LastMap = a; LastW = w; LastH = h; LastTop = top; LastGl = gl; LastWidths = new List<int>(); foreach (int[] g in gl) LastWidths.Add(fw[g[1]]);
    if (gl.Count == 0) { res.Why = "no glyph"; return res; }
    // ink after the last glyph (past its soft edge): the number goes on beyond the box
    // (the strongest point there, in the text's rows: the start of a 7 is only its top stroke)
    double afterMax = 0;
    {
      int[] lg = gl[gl.Count - 1]; int e = lg[0] + fw[lg[1]] + Math.Max(1, Rnd(1.5 * kx));
      int ya = Math.Max(0, top - 1), yb = Math.Min(h - 1, top + Rnd(19 * ky) + 1);
      for (int x = e; x < w; x++) for (int y = ya; y <= yb; y++) afterMax = Math.Max(afterMax, a[y * w + x]);
    }
    res.After = afterMax;
    bool after = afterMax >= AfterMax;
    StringBuilder tx = new StringBuilder(); List<double> kxs = new List<double>();
    double worst = 0, lead = 9;
    for (int gi = 0; gi < gl.Count; gi++) {
      int[] g = gl[gi]; int v = g[1], gx = g[0], ww = fw[v];
      tx.Append(sh[fc[v]].Ch);
      // every shape tried over the same columns (one more each side), at every width, place and height (a row either way) that
      // fits: this one must be close, and the best other one clearly worse
      int l = gx - 1, r = gx + ww + 1; double[] dc = new double[sh.Length];
      for (int i = 0; i < dc.Length; i++) dc[i] = 9;
      for (int u = 0; u < fs.Count; u++) {
        for (int ux = l; ux + fw[u] <= r; ux++) for (int dy = -1; dy <= 1; dy++) {
          double t, c = Cost(a, w, h, l, r, top + dy, fs[u], ux, fw[u], th, out t); c /= Math.Max(1e-9, t);
          if (c < dc[fc[u]]) dc[fc[u]] = c;
        }
      }
      int bi = -1; double b2 = 9;
      for (int i = 0; i < dc.Length; i++) if (i != fc[v] && dc[i] < b2) { b2 = dc[i]; bi = i; }
      worst = Math.Max(worst, dc[fc[v]]);
      lead = Math.Min(lead, b2 - dc[fc[v]]);
      if (sh[fc[v]].Ch == '1') {
        // a 1 is narrow: over its own columns a 4 whose thin left strokes had faded read as a 1, those strokes left out between it
        // and the glyph before (2026-12-28 test). So it must also win over all the columns between its neighbours
        double cl = gx - 3.5 * kx;
        int l1 = gi > 0 ? gl[gi - 1][0] + fw[gl[gi - 1][1]] : (int)Math.Floor(cl);
        int r1 = gi + 1 < gl.Count ? gl[gi + 1][0] : (int)Math.Ceiling(cl + 10.667 * kx);
        l1 = Math.Min(l1, gx - 1); r1 = Math.Max(r1, gx + ww + 1);
        double[] dd = new double[sh.Length];
        for (int i = 0; i < dd.Length; i++) dd[i] = 9;
        for (int u = 0; u < fs.Count; u++) {
          for (int ux = l1; ux + fw[u] <= r1; ux++) for (int dy = -1; dy <= 1; dy++) {
            double t, c = Cost(a, w, h, l1, r1, top + dy, fs[u], ux, fw[u], th, out t); c /= Math.Max(1e-9, t);
            if (c < dd[fc[u]]) dd[fc[u]] = c;
          }
        }
        double o2 = 9;
        for (int i = 0; i < dd.Length; i++) if (i != fc[v] && dd[i] < o2) o2 = dd[i];
        lead = Math.Min(lead, o2 - dd[fc[v]]);
        if (DbgB != null) DbgB.Append("[cell ").Append(dd[fc[v]].ToString("0.00")).Append('/').Append(o2.ToString("0.00")).Append(']');
      }
      if (DbgB != null) DbgB.Append(' ').Append(sh[fc[v]].Ch).Append(dc[fc[v]].ToString("0.00")).Append(bi >= 0 ? sh[bi].Ch : '?').Append(b2.ToString("0.00"));
      double ex = Ext(a, w, h, gx - 1, gx + ww + 1);
      if (sh[fc[v]].Ext > 0 && ex > 0) kxs.Add(ex / sh[fc[v]].Ext);
    }
    res.Worst = worst; res.Gap = lead;
    if (kxs.Count > 0) { kxs.Sort(); res.Kx = kxs[kxs.Count / 2] * sx; }
    // the picture's scale across from the steps (a digit one step, a unit sign two): the left edges of the first and last glyph
    if (!pos && gl.Count >= 3) {
      double units = 0;
      for (int i = 0; i + 1 < gl.Count; i++) { char ch = sh[fc[gl[i][1]]].Ch; units += ch == 'M' || ch == 'E' ? 2 : 1; }
      char c0c = sh[fc[gl[0][1]]].Ch, c1c = sh[fc[gl[gl.Count - 1][1]]].Ch;
      double la = gl[0][0] - (c0c == '1' ? 3.5 * kx : 0), lb = gl[gl.Count - 1][0] - (c1c == '1' ? 3.5 * kx : 0);
      if (units > 0 && lb > la) res.Kx = (lb - la) / (units * 10.667) * sx;
    }
    int[] lastG = gl[gl.Count - 1];
    res.Raw = tx.ToString(); res.Left = x0 + Rnd(gl[0][0] * sx); res.Right = x0 + Rnd((lastG[0] + fw[lastG[1]]) * sx); res.Clean = clean;
    string txt = res.Raw;
    if (!clean) { res.Why = "ink left out"; return res; }
    if (after) { res.Why = "ink after"; return res; }
    if (worst > MatchMaxB) { res.Why = "far"; return res; }
    if (lead < MatchGapB) { res.Why = "close"; return res; }
    if (Math.Abs(res.Right - right) > 1.5 * kx * sx + 1.5) { res.Why = "end"; return res; }
    // the steps: the left edges (a 1 stands 3.5 units into its place) a step apart, two after a unit sign
    double P = 10.667 * kx; int wide = 0, wideAt = -1;
    for (int i = 0; i + 1 < gl.Count; i++) {
      double l0 = gl[i][0] - (txt[i] == '1' ? 3.5 * kx : 0), l1 = gl[i + 1][0] - (txt[i + 1] == '1' ? 3.5 * kx : 0), d = (l1 - l0) / P;
      bool unit = txt[i] == 'M' || txt[i] == 'E';
      if (unit ? d >= 1.75 && d <= 2.25 : d >= 0.75 && d <= 1.3) continue;
      if (pos && !unit && d >= 2.4 && d <= 3.5) { wide++; wideAt = i; continue; }
      res.Why = "step " + i + " " + d.ToString("0.00"); return res;
    }
    if (pos) {
      if (txt.Length != 8 || wide != 1 || wideAt != 3) { res.Why = "not a position"; return res; }
      foreach (char c in txt) if (c < '0' || c > '9') { res.Why = "not a position"; return res; }
    } else if (wide != 0 || Value(txt) < 0) { res.Why = "not a number"; return res; }
    res.Text = txt;
    return res;
  }
  static readonly double[] RowY = { 910, 940, 969 }, RowH = { 29, 28, 30 };
  // ink of the number font just outside a box: there is none beside a box in its right place (a box one glyph off still read a
  // whole number, 2026-12-27 test)
  static bool Ink(Pix p, int x0, int y0, int w, int h, bool cream) {
    int n = 0;
    for (int y = Math.Max(0, y0); y < Math.Min(p.H, y0 + h); y++) for (int x = Math.Max(0, x0); x < Math.Min(p.W, x0 + w); x++) if (cream ? p.Cream(x, y) : p.Green(x, y)) n++;
    return n >= 3;
  }
  // The three rows with one way of placing: values (-1 unreadable) and raw texts. ok[i]: row i looks right, every glyph inside
  // its box, 20 units high, and the last one ending at x 1891 (the numbers are right-aligned there). Without the last check a box
  // placed too far right read the EXP row without its first digit as a whole number (2026-12-27 test, a stretched 2560x1080 picture).
  // the glyphs' widths against the shapes' widths (measured at 1927): the picture's scale across, as the last Rows saw it (0: none)
  static double rowsKx = 0;
  static Dictionary<char, double> shapeW;
  static double MeanW(char c) {
    if (shapeW == null) {
      Dictionary<char, double> s = new Dictionary<char, double>(); Dictionary<char, int> n = new Dictionary<char, int>();
      foreach (Shape q in Shapes()) { double a; s.TryGetValue(q.Ch, out a); s[q.Ch] = a + q.W; int b; n.TryGetValue(q.Ch, out b); n[q.Ch] = b + 1; }
      Dictionary<char, double> o = new Dictionary<char, double>();
      foreach (KeyValuePair<char, double> e in s) o[e.Key] = e.Value / n[e.Key];
      shapeW = o;
    }
    double w; return shapeW.TryGetValue(c, out w) ? w : 0;
  }
  // the last Rows read a row in the second font; how many green glyphs it found; whether it saw the second font's letters at all
  static bool rowsB, rowsBSeen; static int rowsA;
  // glyphs read in the three rows (a number cut short by a box placed too far left has fewer)
  static int Glyphs(string[] raw) { int n = 0; foreach (string t in raw) if (t != null) n += t.StartsWith("b:") ? t.Length - 2 : t.Length; return n; }
  static long[] Rows(Pix p, int kind, double m, string[] raw, bool[] ok) {
    long[] v = new long[3];
    List<double> kx = new List<double>();
    rowsB = false; rowsBSeen = false; rowsA = 0;
    for (int i = 0; i < 3; i++) {
      double[] r = Map(kind, m, p.W, p.H, 1668, RowY[i], 232, RowH[i], true, true);
      int x0 = Rnd(r[0]), y0 = Rnd(r[1]), w = Rnd(r[2]), h = Rnd(r[3]); double k = r[4], ky = r[3] / RowH[i];
      List<Piece> ps = Pieces(p, x0, y0, w, h, k, false);
      raw[i] = Text(ps); v[i] = Value(raw[i]); Note(ps); rowsA += ps.Count;
      foreach (Piece q in ps) { double mw = MeanW(q.Ch); if (mw > 0) kx.Add(q.W / mw); }
      bool c = ps.Count > 0;
      foreach (Piece q in ps) {
        if (q.Y <= y0 || q.Y + q.H >= y0 + h || q.X <= x0 || q.X + q.W >= x0 + w) c = false;
        if (Math.Abs(q.H - 20.5 * ky) > 2.5 * ky + 1) c = false;
      }
      if (c) { Piece last = ps[ps.Count - 1]; if (Math.Abs(last.X + last.W - (r[0] + 224 * k)) > 6 * k + 1) c = false; }
      if (c && (Ink(p, x0 - Rnd(12 * k), y0, Rnd(12 * k), h, false) || Ink(p, x0 + w, y0, Rnd(12 * k), h, false))) c = false;
      ok[i] = c;
      if (ps.Count == 0) {
        // none of the green glyphs: the row may be in the other font (a click on the numbers switches to it, 2026-12-28), right-
        // aligned at x 1893.5; RowB checks the row by itself (every glyph close to its shape, the steps, the end, what is behind)
        double[] rb = Map(kind, m, p.W, p.H, 1740, RowY[i], 154, RowH[i], true, true);
        BRow b = RowB(p, Rnd(rb[0]), Rnd(rb[1]), Rnd(rb[2]), Rnd(rb[3]), rb[4], rb[3] / RowH[i], rb[0] + 153.5 * rb[4], i);
        if (b.Raw.Length > 0) { raw[i] = "b:" + b.Raw; rowsBSeen = true; }
        if (b.Text.Length > 0) { v[i] = Value(b.Text); ok[i] = v[i] >= 0; if (b.Kx > 0) kx.Add(b.Kx); rowsB = true; }
      }
    }
    if (kx.Count > 0) { kx.Sort(); rowsKx = kx[kx.Count / 2]; } else rowsKx = 0;
    return v;
  }
  static bool Good(long[] v, bool[] ok) { return ok[0] && ok[1] && ok[2] && v[0] >= 0 && v[1] >= 0 && v[2] >= 0; }
  // the picture size at which all three rows last read right with LayK. Only at that size (or on a 16:9 picture, where every way
  // gives the same places) is a row that reads right by itself kept when the others do not (a box two rows off read the HP row as
  // the EXP row, 2026-12-27 test).
  static int okW = -1, okH = -1;
  static bool Sure(Pix p) { return (p.W == okW && p.H == okH) || Math.Abs((p.W / RW) / (p.H / RH) - 1) <= 0.012; }
  // After a search that found nothing, the next one waits this many seconds (the panel may be covered or off screen; a search
  // reads the rows some 25 times). Tests set 0.
  public static double ScanWait = 15;
  static DateTime scanAt = DateTime.MinValue;
  // find the way of placing with which all three rows read right; the one found before is tried first. When none does, only the
  // rows that look right with the first way keep their values.
  static long[] Find(Pix p, string[] raw) {
    int bk = LayK < 0 ? 3 : LayK; double bm = LayM; bool[] ok = new bool[3];
    long[] first = Rows(p, bk, bm, raw, ok);
    double ra = p.W / RW, rb = p.H / RH;
    bool square = Math.Abs(ra / rb - 1) <= 0.012;          // a 16:9 picture: every way gives the same places
    bool firstGood = Good(first, ok), firstB = rowsB, firstBSeen = rowsBSeen; int firstA = rowsA;
    // In the second font a box placed too far left can read the start of each number as all of it (the box's end falls between two
    // glyphs, 2026-12-28 test), so on a picture that is not 16:9 the way is kept only after the others were tried too: the way
    // that reads the most glyphs wins (as before, a way kept at this size is not searched again)
    if (firstGood && (!firstB || square || (p.W == okW && p.H == okH))) { LayK = bk; LayM = bm; okW = p.W; okH = p.H; scanAt = DateTime.MinValue; return first; }
    string[] firstRaw = (string[])raw.Clone(); double firstKx = rowsKx;
    bool sure = Sure(p);
    if (!firstGood) for (int i = 0; i < 3; i++) if (!ok[i] || !sure) first[i] = -1;
    if (!firstGood && (square || DateTime.Now < scanAt)) return first;
    string[] tmp = new string[3]; bool[] ok2 = new bool[3];
    // (when the rows showed the second font's letters and none of the green glyphs, fewer steps: those rows cost more to read)
    int n = firstA == 0 && firstBSeen ? 6 : 20;
    bool[] good = new bool[n + 1];
    for (int i = 0; i <= n; i++) { long[] v = Rows(p, 2, (double)i / n, tmp, ok2); good[i] = Good(v, ok2); }
    int lo = -1, hi = -2;
    for (int i = 0; i <= n; ) {
      if (good[i]) { int j = i; while (j < n && good[j + 1]) j++; if (j - i > hi - lo) { lo = i; hi = j; } i = j + 1; } else i++;
    }
    List<int[]> cand = new List<int[]>();       // {kind, m * 100}
    if (lo >= 0) {
      int iMin = ra <= rb ? 0 : n;
      if (iMin >= lo && iMin <= hi) cand.Add(new int[] { 0, 0 });
      else if (n - iMin >= lo && n - iMin <= hi) cand.Add(new int[] { 1, 0 });
      else if (n / 2 >= lo && n / 2 <= hi) cand.Add(new int[] { 2, 50 });
      else cand.Add(new int[] { 2, Rnd((lo + hi) / 2.0 / n * 100) });
    }
    cand.Add(new int[] { 3, 0 }); cand.Add(new int[] { 4, 0 }); cand.Add(new int[] { 0, 0 });
    // Two ways can both read right when they put the rows in the same places (a stretched picture, and one stuck to a corner with
    // the larger ratio, on a window taller than 16:9); they differ across, so the glyphs' widths pick the way (the item panel the
    // page docks onto is placed with it). An earlier way in the list stays unless a later one fits clearly better.
    long[] best = null; string[] bestRaw = null; int[] bestC = null; double bestFit = double.MaxValue; int bestLen = 0;
    if (firstGood) {
      double kc = Map(bk, bm, p.W, p.H, 0, 0, 1, 1, true, true)[4];
      best = first; bestRaw = firstRaw; bestC = new int[] { bk, Rnd(bm * 100) }; bestLen = Glyphs(firstRaw);
      bestFit = firstKx > 0 ? Math.Abs(Math.Log(firstKx / kc)) : 0;
    }
    foreach (int[] c in cand) {
      if (c[0] == bk && (c[0] != 2 || Math.Abs(c[1] / 100.0 - bm) < 0.005)) continue;
      long[] v = Rows(p, c[0], c[1] / 100.0, tmp, ok2);
      if (!Good(v, ok2)) continue;
      double kc = Map(c[0], c[1] / 100.0, p.W, p.H, 0, 0, 1, 1, true, true)[4];
      double fit = rowsKx > 0 ? Math.Abs(Math.Log(rowsKx / kc)) : 0;
      int len = Glyphs(tmp);
      bool better = best == null || (rowsB && len > bestLen) || ((!rowsB || len == bestLen) && fit < bestFit - 0.01);
      if (better) { bestFit = fit; best = v; bestRaw = (string[])tmp.Clone(); bestC = c; bestLen = len; }
    }
    if (best != null) { LayK = bestC[0]; LayM = bestC[1] / 100.0; okW = p.W; okH = p.H; Array.Copy(bestRaw, raw, 3); scanAt = DateTime.MinValue; return best; }
    scanAt = DateTime.Now.AddSeconds(ScanWait);
    return first;
  }

  // "hp,mp,xp,ph,pm" (hp/mp/xp -1 when unreadable; ph/pm = pure HP/MP, see below); "" when the game picture could not be taken.
  public static string Read(IntPtr game) {
    int why;
    using (Bitmap bmp = Shot(game, out why)) {
      if (bmp == null) { Diag = why + ",0,0"; return ""; }
      return ReadBmp(bmp);
    }
  }
  public static string LastRaw = "";
  public static string ReadBmp(Bitmap bmp) {
    Pix p = new Pix(bmp);
    string[] raw = new string[3];
    long[] v = Find(p, raw);
    LastRaw = string.Join("|", raw);
    bool any = v[0] >= 0 || v[1] >= 0 || v[2] >= 0;
    Diag = (any ? "0," : "3,") + p.W + "," + p.H + "," + LayName(LayK < 0 ? 3 : LayK, LayM);
    // pure HP / MP when page 2 of the status window is open: -1 not open, -2 text recognition needed, -3 open but not readable
    long ph = -1, pm = -1;
    PurePng[0] = PurePng[1] = null; PureGuess[0] = PureGuess[1] = null; PureCand[0] = PureCand[1] = null; PureAlt[0] = PureAlt[1] = -1;
    PureNote = "";
    long[] pv = PureRead(p);
    ph = pv[0]; pm = pv[1];
    return v[0] + "," + v[1] + "," + v[2] + "," + ph + "," + pm;
  }

  // ---- page 2 of the status window (S, then Page Down) shows the pure HP / MP, without equipment (2026-12-15) ----
  // The gold labels tell that the page is open. The values are in a dark, evenly spaced font, right-aligned at x 1850.
  // A digit is cut off where a column has no ink, then told apart by how much ink fills each of 4x6 boxes (only the 3 biggest
  // differences count, so the parchment behind does not blur them). Measured on one 1927x1084 picture; 4 and 9 were not on it,
  // so a digit that is not clearly one of the others is left to text recognition (PurePng / PureGuess / PureFix), which may only
  // choose among the digits it can be (PureCand): the one or two shapes it is near, or else 4 or 9.
  // 2026-12-27: the labels and values are looked for around their places (other window sizes than 1927 were not read before);
  // as in the Mac version of 2026-12-22.
  static readonly string[] PureLab = { "04044795573845573504479554176747443567973532453377304647441044044400440445001202", "04397595792472472614779554157647532975973510333377203447531032045400320436001102" };
  static readonly int[] PureLabW = { 79, 77 }, PureLabH = { 25, 25 };
  const double PureLabMax = 0.15;
  const string PureCh = "02356789";
  static readonly double[][] PureT = {
    new double[] { 0.35, 0.42, 0.33, 0.33, 0.89, 0.00, 0.00, 0.89, 0.89, 0.00, 0.00, 0.89, 0.89, 0.00, 0.00, 0.89, 0.89, 0.00, 0.00, 0.89, 0.18, 0.56, 0.51, 0.18 },
    new double[] { 0.43, 0.57, 0.44, 0.41, 0.59, 0.00, 0.00, 0.89, 0.00, 0.04, 0.35, 0.28, 0.06, 0.43, 0.11, 0.00, 0.67, 0.00, 0.00, 0.00, 0.89, 0.56, 0.63, 0.52 },
    new double[] { 0.35, 0.44, 0.48, 0.46, 0.59, 0.00, 0.00, 0.89, 0.00, 0.15, 0.59, 0.25, 0.00, 0.00, 0.00, 0.79, 0.59, 0.00, 0.00, 0.84, 0.18, 0.51, 0.56, 0.14 },
    new double[] { 0.96, 0.59, 0.54, 0.35, 0.89, 0.00, 0.00, 0.00, 0.96, 0.67, 0.67, 0.07, 0.30, 0.00, 0.00, 0.89, 0.15, 0.00, 0.00, 0.89, 0.33, 0.48, 0.56, 0.26 },
    new double[] { 0.33, 0.33, 0.59, 0.37, 0.89, 0.00, 0.00, 0.00, 0.96, 0.44, 0.33, 0.04, 0.89, 0.00, 0.00, 0.89, 0.89, 0.00, 0.00, 0.89, 0.04, 0.56, 0.56, 0.18 },
    new double[] { 0.95, 0.55, 0.54, 0.86, 0.55, 0.00, 0.00, 0.89, 0.00, 0.00, 0.35, 0.29, 0.00, 0.04, 0.40, 0.05, 0.00, 0.32, 0.22, 0.00, 0.00, 0.27, 0.22, 0.00 },
    new double[] { 0.37, 0.67, 0.54, 0.35, 0.89, 0.00, 0.00, 0.89, 0.37, 0.67, 0.61, 0.20, 0.89, 0.00, 0.00, 0.81, 0.89, 0.00, 0.00, 0.89, 0.13, 0.57, 0.44, 0.18 },
    new double[] { 0.18, 0.56, 0.56, 0.04, 0.89, 0.00, 0.00, 0.89, 0.89, 0.00, 0.00, 0.89, 0.04, 0.33, 0.44, 0.96, 0.00, 0.00, 0.00, 0.89, 0.37, 0.59, 0.33, 0.33 }
  };
  public static byte[][] PurePng = new byte[2][];
  public static string[] PureGuess = new string[2];
  public static string[][] PureCand = new string[2][];
  // the value the shapes alone gave, for when text recognition does not agree (-1: a digit the shapes could not tell)
  public static long[] PureAlt = new long[] { -1, -1 };
  public static string PureNote = "";
  // test only: label shapes and digit shapes learned from a picture (null: the tables above)
  public static string[] TestLab = null;
  public static double[][] TestTpl = null; public static string TestCh = null;

  static List<int[]> Runs(int n, int gap, Func<int, bool> on) {
    List<int[]> o = new List<int[]>(); int s = -1, last = -1;
    for (int i = 0; i <= n; i++) {
      bool v = i < n && on(i);
      if (v) { if (s < 0) s = i; last = i; }
      if (s >= 0 && (i == n || (!v && i - last > gap))) { o.Add(new int[] { s, last }); s = -1; }
    }
    return o;
  }
  sealed class Lab { public int Xa, Xb, Ya, Yb; public double D; public string Bits; }
  // i = 0 total HP, 1 total MP label: gold points within the label's place widened by 24 (across) and 14 (down) units;
  // the band of gold rows nearest the expected middle and about as tall as a label, then the group of letters there.
  static Lab PureLabel(Pix p, int i, int kind, double lm, double maxD) {
    double mx = 24, my = 14;
    double[] r = Map(kind, lm, p.W, p.H, 1494 - mx, 349 + 43 * i - my, 100 + 2 * mx, 30 + 2 * my, true, false);
    double k = r[4], ky = r[3] / (30 + 2 * my);
    int x0 = Math.Max(0, Rnd(r[0])), y0 = Math.Max(0, Rnd(r[1])), x1 = Math.Min(p.W, Rnd(r[0] + r[2])), y1 = Math.Min(p.H, Rnd(r[1] + r[3]));
    int w = x1 - x0, h = y1 - y0;
    if (w <= 8 || h <= 8) return null;
    bool[] m = new bool[w * h]; int[] rowN = new int[h]; int n = 0;
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) if (p.Gold(x0 + x, y0 + y)) { m[y * w + x] = true; rowN[y]++; n++; }
    if (n < 40) { PureNote += " l" + i + ":n" + n; return null; }
    double eh = PureLabH[i] * ky, ew = PureLabW[i] * k, cy = r[1] + (my + 15) * ky;
    int[] band = null; double bd = double.MaxValue;
    foreach (int[] t in Runs(h, Math.Max(1, Rnd(1.5 * ky)), delegate (int y) { return rowN[y] > 0; })) {
      double hh = t[1] - t[0] + 1;
      if (hh < 0.6 * eh || hh > 1.6 * eh) continue;
      double d = Math.Abs(y0 + (t[0] + t[1]) / 2.0 - cy);
      if (d < bd) { bd = d; band = t; }
    }
    if (band == null) { PureNote += " l" + i + ":band"; return null; }
    int[] colN = new int[w];
    for (int y = band[0]; y <= band[1]; y++) for (int x = 0; x < w; x++) if (m[y * w + x]) colN[x]++;
    double ex0 = r[0] + mx * k, ex1 = r[0] + (mx + 100) * k;
    int[] grp = null; double gv = 0;
    foreach (int[] g in Runs(w, Math.Max(2, Rnd(6 * k)), delegate (int x) { return colN[x] > 0; })) {
      double ov = Math.Min(x0 + g[1] + 1, ex1) - Math.Max(x0 + g[0], ex0);
      if (ov > gv) { gv = ov; grp = g; }
    }
    if (grp == null) { PureNote += " l" + i + ":grp"; return null; }
    int ya = band[1], yb = band[0];
    for (int y = band[0]; y <= band[1]; y++) for (int x = grp[0]; x <= grp[1]; x++) if (m[y * w + x]) { if (y < ya) ya = y; if (y > yb) yb = y; break; }
    int xa = grp[0], xb = grp[1], gw = xb - xa + 1, gh = yb - ya + 1;
    if (Math.Abs(gw - ew) > 0.15 * ew + 1 || Math.Abs(gh - eh) > 0.2 * eh + 1) { PureNote += " l" + i + ":" + gw + "x" + gh; return null; }
    StringBuilder bits = new StringBuilder();
    for (int gy = 0; gy < GH; gy++) for (int gx = 0; gx < GW; gx++) {
      int a = xa + gx * gw / GW, b = xa + (gx + 1) * gw / GW, c = ya + gy * gh / GH, d = ya + (gy + 1) * gh / GH;
      if (b <= a) b = a + 1; if (d <= c) d = c + 1;
      int t = 0, q = 0; for (int y = c; y < d; y++) for (int x = a; x < b; x++) { t++; if (m[y * w + x]) q++; }
      bits.Append((char)('0' + (int)Math.Round(9.0 * q / t)));
    }
    double dd = Dist(bits.ToString(), (TestLab ?? PureLab)[i]);
    if (dd > maxD) { PureNote += " l" + i + ":d" + dd.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture); return null; }
    Lab l = new Lab(); l.Xa = x0 + xa; l.Xb = x0 + xb; l.Ya = y0 + ya; l.Yb = y0 + yb; l.D = dd; l.Bits = bits.ToString();
    return l;
  }
  sealed class Cut { public bool[] M; public int W, X0, Y0; public double K, Ky; public List<int[]> Ps; }   // Ps: left, right, top, bottom
  // one value row: dark points from the label's height (3 units more above and below), x 1726 to 1866; the digits ending
  // right at x 1850 and those evenly spaced to their left (wider where a comma sits). null when it does not look like a value.
  static Cut PureCut(Pix p, int i, int kind, double lm, Lab lb) {
    double[] r = Map(kind, lm, p.W, p.H, 1726, 356 + 43 * i, 140, 21, true, false);
    double k = r[4], ky = r[3] / 21;
    int x0 = Math.Max(0, Rnd(r[0])), x1 = Math.Min(p.W, Rnd(r[0] + r[2]));
    int y0 = Math.Max(0, lb.Ya - Rnd(3 * ky)), y1 = Math.Min(p.H, lb.Yb + 1 + Rnd(3 * ky));
    int w = x1 - x0, h = y1 - y0;
    if (w <= 8 || h <= 8) return null;
    bool[] m = new bool[w * h]; int[] rowN = new int[h];
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) if (p.Lum(x0 + x, y0 + y) < 85) { m[y * w + x] = true; rowN[y]++; }
    // a line across (dark over 60 percent of the row) is not part of the digits: on the Mac picture a divider ran into the MP row
    for (int y = 0; y < h; y++) if (rowN[y] * 10 >= w * 6) { for (int x = 0; x < w; x++) m[y * w + x] = false; rowN[y] = 0; }
    // the rows of the value: within the value's own width (up to its right end), rows with enough ink (over 20 percent of the
    // most) that touch the label's height; the band with the most ink (leaves out a frame edge to the right, a tick under a line)
    double ex = r[0] + (1850 - 1726) * k, tol = 6 * k + 1; int xr = Math.Max(1, Math.Min(w, (int)(ex + tol) - x0 + 1));
    int[] rowV = new int[h]; int peak = 0;
    for (int y = 0; y < h; y++) { for (int x = 0; x < xr; x++) if (m[y * w + x]) rowV[y]++; peak = Math.Max(peak, rowV[y]); }
    int need = Math.Max(2, (int)Math.Ceiling(0.2 * peak));
    int[] t = null; int most = 0;
    foreach (int[] u in Runs(h, 1, delegate (int y) { return rowV[y] >= need; })) {
      if (y0 + u[1] < lb.Ya || y0 + u[0] > lb.Yb) continue;
      int ink = 0; for (int y = u[0]; y <= u[1]; y++) ink += rowV[y];
      if (ink > most) { most = ink; t = u; }
    }
    if (t == null) return null;
    int[] col = new int[w];
    for (int y = 0; y < h; y++) {
      if (y < t[0] || y > t[1]) { for (int x = 0; x < w; x++) m[y * w + x] = false; continue; }
      for (int x = 0; x < w; x++) if (m[y * w + x]) col[x]++;
    }
    int minInk = Math.Max(6, (int)(14 * k * k)), minH = Math.Max(5, (int)(9 * k));
    // pieces, then the bits a rounded corner cut off (a faint corner split a 6 and a 0 on the Mac picture): a neighbour 1 or 2
    // columns away joins when the two together are no wider than one digit (two digits together are wider than that)
    List<int[]> all = Runs(w, 0, delegate (int x) { return col[x] > 0; });
    int fg = Math.Max(1, Rnd(0.8 * k)); double cap = 11 * k + 1;
    for (int j = 0; j + 1 < all.Count; ) {
      if (all[j + 1][0] - all[j][1] - 1 <= fg && all[j + 1][1] - all[j][0] + 1 <= cap) { all[j][1] = all[j + 1][1]; all.RemoveAt(j + 1); } else j++;
    }
    List<int[]> ps = new List<int[]>();
    foreach (int[] c in all) {
      int ya = h, yb = -1, ink = 0;
      for (int y = t[0]; y <= t[1]; y++) for (int x = c[0]; x <= c[1]; x++) if (m[y * w + x]) { ink++; if (y < ya) ya = y; if (y > yb) yb = y; }
      if (ink >= minInk && yb - ya + 1 >= minH) ps.Add(new int[] { c[0], c[1], ya, yb });
    }
    int li = -1;
    for (int j = ps.Count - 1; j >= 0; j--) if (x0 + ps[j][1] <= ex + tol) { li = j; break; }
    if (li < 0 || Math.Abs(x0 + ps[li][1] - ex) > tol) { PureNote += " v" + i + ":end"; return null; }
    int fi = li;
    while (fi > 0 && ((ps[fi][0] + ps[fi][1]) - (ps[fi - 1][0] + ps[fi - 1][1])) / 2.0 / k <= 26) fi--;
    List<int[]> sel = ps.GetRange(fi, li - fi + 1); int n = sel.Count;
    if (n > 8) { PureNote += " v" + i + ":n" + n; return null; }
    int H = 0; foreach (int[] q in sel) H = Math.Max(H, q[3] - q[2] + 1);
    foreach (int[] q in sel) if (q[3] - q[2] + 1 < 0.85 * H || q[1] - q[0] + 1 > 13 * k + 1) { PureNote += " v" + i + ":size"; return null; }   // a minus sign, a speck, a dark patch
    for (int j = 0; j < n - 1; j++) {                                              // even steps, and a wider one where a comma sits
      double a = (sel[n - 1 - j][0] + sel[n - 1 - j][1]) / 2.0, b = (sel[n - 2 - j][0] + sel[n - 2 - j][1]) / 2.0, gap = (a - b) / k;
      if ((j + 1) % 3 == 0 ? (gap < 17 || gap > 24) : (gap < 7 || gap > 14)) { PureNote += " v" + i + ":gap"; return null; }
    }
    Cut cu = new Cut(); cu.M = m; cu.W = w; cu.X0 = x0; cu.Y0 = y0; cu.K = k; cu.Ky = ky; cu.Ps = sel;
    return cu;
  }
  static double[] PureFeat(bool[] m, int w, int[] p) {
    int s = p[0], e = p[1], ya = p[2], yb = p[3]; double pw = e - s + 1, ph = yb - ya + 1;
    double[] f = new double[24];
    for (int gy = 0; gy < 6; gy++) for (int gx = 0; gx < 4; gx++) {
      double xa = s + gx * pw / 4, xb = s + (gx + 1) * pw / 4, yc = ya + gy * ph / 6, yd = ya + (gy + 1) * ph / 6, t = 0, q = 0;
      for (int y = (int)yc; y <= Math.Min((int)yd, yb); y++) {
        double fy = Math.Min(y + 1, yd) - Math.Max(y, yc); if (fy <= 0) continue;
        for (int x = (int)xa; x <= Math.Min((int)xb, e); x++) {
          double fx = Math.Min(x + 1, xb) - Math.Max(x, xa); if (fx <= 0) continue;
          t += fx * fy; if (m[y * w + x]) q += fx * fy;
        }
      }
      f[gy * 4 + gx] = t > 0 ? q / t : 0;
    }
    return f;
  }
  static double Top3(double[] a, double[] b) {
    double m1 = 0, m2 = 0, m3 = 0;
    for (int i = 0; i < a.Length; i++) {
      double d = Math.Abs(a[i] - b[i]);
      if (d > m1) { m3 = m2; m2 = m1; m1 = d; } else if (d > m2) { m3 = m2; m2 = d; } else if (d > m3) m3 = d;
    }
    return (m1 + m2 + m3) / 3;
  }
  // both pure values with one way of placing; {-1, -1} when page 2 is not open
  static long[] PureRead(Pix p) {
    int kind = LayK < 0 ? 3 : LayK; double lm = LayM;
    // the label shapes were measured at 1927; at other sizes the letters land a point this way or that, so a little more is allowed
    double[] kk = Map(kind, lm, p.W, p.H, 0, 0, 100, 100, true, false);
    double lmax = Math.Abs(kk[4] - 1) > 0.002 ? PureLabMax + 0.05 : PureLabMax;
    Lab a = PureLabel(p, 0, kind, lm, lmax), c = PureLabel(p, 1, kind, lm, lmax);
    if (a == null || c == null) return new long[] { -1, -1 };
    double[] ks = Map(kind, lm, p.W, p.H, 0, 0, 100, 100, true, false); double k = ks[2] / 100, ky = ks[3] / 100;
    // the two labels start at the same x, 43 units apart
    if (Math.Abs(c.Ya - a.Ya - 43 * ky) > 4 * ky + 1 || Math.Abs(c.Xa - a.Xa) > 4 * k + 1) return new long[] { -1, -1 };
    long[] v = new long[2];
    Lab[] labs = { a, c };
    for (int i = 0; i < 2; i++) {
      Cut cu = PureCut(p, i, kind, lm, labs[i]);
      if (cu == null) { v[i] = -3; continue; }
      v[i] = PureRow(p, i, cu);
    }
    return v;
  }
  // one value -> the number; -2 when text recognition has to settle a digit (PurePng[i], PureGuess[i], PureCand[i], PureAlt[i])
  static long PureRow(Pix p, int i, Cut cu) {
    List<int[]> ps = cu.Ps; int n = ps.Count; double k = cu.K, ky = cu.Ky;
    double[][] T = TestTpl ?? PureT; string TC = TestCh ?? PureCh;
    StringBuilder g = new StringBuilder(), g2 = new StringBuilder(); bool unsure = false, unknown = false; string[] cand = new string[n];
    for (int j = 0; j < n; j++) {
      int[] q = ps[j]; cand[j] = "";
      if (q[1] - q[0] + 1 <= 0.45 * (q[3] - q[2] + 1)) { g.Append('1'); g2.Append('1'); continue; }
      double[] f = PureFeat(cu.M, cu.W, q);
      double d0 = 9, d1 = 9; char c0 = '?', c1 = '?';
      for (int t = 0; t < T.Length; t++) { double d = Top3(f, T[t]); if (d < d0) { d1 = d0; c1 = c0; d0 = d; c0 = TC[t]; } else if (d < d1) { d1 = d; c1 = TC[t]; } }
      if (c0 != '9' && d0 <= 0.45 && d1 - d0 >= 0.15) {
        g.Append(c0);
        // clear, but not crisply the same shape (another window size than 1927): text recognition chooses between the two nearest
        if (d0 > 0.15) { g2.Append('?'); cand[j] = c0.ToString() + (d1 <= 0.45 ? c1.ToString() : ""); unsure = true; } else g2.Append(c0);
        continue;
      }
      g.Append('?'); g2.Append('?'); unsure = unknown = true;               // near one or two shapes: one of those; near none: 4 or 9
      cand[j] = d0 <= 0.45 ? c0.ToString() + (d1 <= 0.45 ? c1.ToString() : "") : "49";
    }
    PureGuess[i] = g2.ToString(); PureCand[i] = cand;
    PureAlt[i] = unknown ? -1 : long.Parse(g.ToString());
    if (!unsure) return long.Parse(g.ToString());
    // black digits on white, twice the size (as on a 1927 wide window), for text recognition
    int top = int.MaxValue, bot = 0; foreach (int[] q in ps) { top = Math.Min(top, q[2]); bot = Math.Max(bot, q[3]); }
    int ax = Math.Max(0, cu.X0 + ps[0][0] - Rnd(4 * k)), bx = Math.Min(p.W - 1, cu.X0 + ps[n - 1][1] + Rnd(4 * k));
    int ay = cu.Y0 + top - Rnd(2 * ky), by = Math.Min(p.H - 1, cu.Y0 + bot + Rnd(4 * ky)), y3 = cu.Y0 + bot + Rnd(3 * ky);
    double z = 2.0 / k; int cw = bx - ax + 1, chh = by - ay + 1, ow = Rnd(cw * z), oh = Rnd(chh * z);
    if (cw <= 0 || chh <= 0 || ow <= 0 || oh <= 0) return -2;
    using (Bitmap o = new Bitmap(ow + 40, oh + 40, PixelFormat.Format32bppArgb)) {
      using (Graphics gr = Graphics.FromImage(o)) gr.Clear(Color.White);
      BitmapData d = o.LockBits(new Rectangle(0, 0, o.Width, o.Height), ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
      try {
        int[] row = new int[o.Width];
        for (int y = 0; y < oh; y++) {
          int sy = ay + Math.Min(chh - 1, (int)(y / z));
          IntPtr line = new IntPtr(d.Scan0.ToInt64() + (long)(20 + y) * d.Stride);
          Marshal.Copy(line, row, 0, o.Width);
          for (int x = 0; x < ow; x++) {
            int sx = ax + Math.Min(cw - 1, (int)(x / z));
            if (sy >= 0 && sy >= cu.Y0 + top && sy <= y3 && p.Lum(sx, sy) < 100) row[20 + x] = unchecked((int)0xFF000000);
          }
          Marshal.Copy(row, 0, line, o.Width);
        }
      } finally { o.UnlockBits(d); }
      using (MemoryStream ms = new MemoryStream()) { o.Save(ms, ImageFormat.Png); PurePng[i] = ms.ToArray(); }
    }
    return -2;
  }
  // the number text recognition read, kept only when it agrees with every digit that was clear and puts in each unclear place
  // one of the digits that place can be; -1 otherwise
  public static long PureFix(int i, string text) {
    string g = PureGuess[i]; string[] cand = PureCand[i]; if (g == null || cand == null || cand.Length != g.Length || text == null) return -1;
    StringBuilder d = new StringBuilder(); foreach (char c in text) if (c >= '0' && c <= '9') d.Append(c);
    if (d.Length != g.Length) return -1;
    for (int j = 0; j < g.Length; j++) if (g[j] == '?' ? cand[j].IndexOf(d[j]) < 0 : g[j] != d[j]) return -1;
    return long.Parse(d.ToString());
  }
  // test only: learn the label shapes and the digit shapes from a picture of page 2 whose two values are given (digits only)
  public static string PureLearn(Bitmap bmp, string v0, string v1) {
    Pix p = new Pix(bmp); int kind = LayK < 0 ? 3 : LayK; double lm = LayM;
    string[] labs = new string[2]; Dictionary<char, double[]> sum = new Dictionary<char, double[]>(); Dictionary<char, int> cnt = new Dictionary<char, int>();
    string[] vals = { v0, v1 };
    for (int i = 0; i < 2; i++) {
      Lab lb = PureLabel(p, i, kind, lm, double.MaxValue); if (lb == null) return "no label " + i + PureNote;
      labs[i] = lb.Bits;
      Cut cu = PureCut(p, i, kind, lm, lb); if (cu == null) return "no value " + i + PureNote;
      string ds = ""; foreach (char ch in vals[i]) if (ch >= '0' && ch <= '9') ds += ch;
      if (ds.Length != cu.Ps.Count) return "count " + cu.Ps.Count + " != " + ds.Length;
      for (int j = 0; j < ds.Length; j++) {
        if (ds[j] == '1') continue;
        double[] f = PureFeat(cu.M, cu.W, cu.Ps[j]);
        if (!sum.ContainsKey(ds[j])) { sum[ds[j]] = new double[24]; cnt[ds[j]] = 0; }
        for (int t = 0; t < 24; t++) sum[ds[j]][t] += f[t];
        cnt[ds[j]]++;
      }
    }
    List<char> keys = new List<char>(sum.Keys); keys.Sort();
    TestLab = labs; TestCh = new string(keys.ToArray()); TestTpl = new double[keys.Count][];
    for (int j = 0; j < keys.Count; j++) { TestTpl[j] = new double[24]; for (int t = 0; t < 24; t++) TestTpl[j][t] = sum[keys[j]][t] / cnt[keys[j]]; }
    return "ok " + TestCh;
  }

  // ---- where the player is (2026-12-15, for following a route) ----
  // Banner: the map-name strip (white letters over the play field, top centre), enlarged on black, as PNG bytes; set by Pos when the
  // strip looks different from the last call (or when asked again), null otherwise. Read with the text recognition built into Windows.
  public static byte[] Banner;
  static long bannerSig = -1;
  // "x,y,n": the position in the bottom row of the status panel (two 4-digit numbers; -1,-1 when unreadable) and n = 1 when a map name is shown
  public static string Pos(IntPtr game, bool again) {
    int why;
    using (Bitmap bmp = Shot(game, out why)) {
      if (bmp == null) return "";
      return PosBmp(bmp, again);
    }
  }
  public static string PosBmp(Bitmap bmp, bool again) {
    Pix p = new Pix(bmp);
    double[] r = MapNow(p.W, p.H, 1680, 1028, 200, 29, true, true);
    List<Piece> pp = Pieces(p, Rnd(r[0]), Rnd(r[1]), Rnd(r[2]), Rnd(r[3]), r[4], true); Note(pp);
    string t = Text(pp);
    int x = -1, y = -1;
    // two 4-digit numbers, the last digit ending at x 1873
    int px0 = Rnd(r[0]), py0 = Rnd(r[1]), pw = Rnd(r[2]), ph = Rnd(r[3]), sw = Rnd(12 * r[4]);
    if (t.Length == 8 && t.IndexOf('?') < 0 && Math.Abs(pp[7].X + pp[7].W - (r[0] + 194 * r[4])) <= 6 * r[4] + 1 && Sure(p)
        && !Ink(p, px0 - sw, py0, sw, ph, true) && !Ink(p, px0 + pw, py0, sw, ph, true)) { x = int.Parse(t.Substring(0, 4)); y = int.Parse(t.Substring(4, 4)); }
    if (x < 0 && Sure(p)) {
      // the other number font (2026-12-28): the same two numbers, right-aligned at x 1893.5
      double[] rb = MapNow(p.W, p.H, 1740, 1028, 154, 29, true, true);
      BRow b = RowB(p, Rnd(rb[0]), Rnd(rb[1]), Rnd(rb[2]), Rnd(rb[3]), rb[4], rb[3] / 29.0, rb[0] + 153.5 * rb[4], 3);
      if (b.Text.Length == 8) { x = int.Parse(b.Text.Substring(0, 4)); y = int.Parse(b.Text.Substring(4, 4)); }
    }
    // the name is centred over the play field (letters at y 8-25 around x 734 on a 1927x1084 picture); the strip's ornaments have no white
    double[] ft = FieldTop(p.W, p.H, 0); double k = ft[2];
    int bx = Math.Max(0, Rnd(ft[0] - 204 * k)), by0 = Math.Max(0, Rnd(ft[1]));
    int bw = Math.Min(Rnd(410 * k), p.W - bx), bh = Math.Min(p.H - by0, Rnd(40 * k));
    long sig = 17; int n = 0, l = bw, rr = -1, top = bh, bot = -1;
    for (int yy = 0; yy < bh; yy++) for (int xx = 0; xx < bw; xx++) {
      if (p.White(bx + xx, by0 + yy)) {
        n++; sig = unchecked(sig * 1000003 + yy * 4096 + xx + 1);
        if (xx < l) l = xx; if (xx > rr) rr = xx; if (yy < top) top = yy; if (yy > bot) bot = yy;
      }
    }
    if (n < 12) sig = 0;
    if (sig != bannerSig || again) {
      bannerSig = sig; Banner = null;
      if (sig != 0) {
        int mg = Math.Max(4, Rnd(8 * k));
        Rectangle src = Rectangle.FromLTRB(Math.Max(0, bx + l - mg), Math.Max(0, by0 + top - mg), Math.Min(p.W, bx + rr + 1 + mg), Math.Min(p.H, by0 + bot + 1 + mg));
        double s = 3.0 / Math.Max(0.5, k);
        int W = Rnd(src.Width * s), H = Rnd(src.Height * s);
        using (Bitmap big = new Bitmap(W + 40, H + 40)) {
          using (Graphics g = Graphics.FromImage(big)) {
            g.Clear(Color.Black); g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.PixelOffsetMode = PixelOffsetMode.Half;
            g.DrawImage(bmp, new Rectangle(20, 20, W, H), src, GraphicsUnit.Pixel);
          }
          using (MemoryStream ms = new MemoryStream()) { big.Save(ms, ImageFormat.Png); Banner = ms.ToArray(); }
        }
      }
    }
    return x + "," + y + "," + (sig == 0 ? "0" : "1");
  }
  // the name row of the panel (name, job sign, level), enlarged, as PNG bytes: for reading the job sign
  public static byte[] NameRow(IntPtr game) {
    int why;
    using (Bitmap bmp = Shot(game, out why)) {
      if (bmp == null) return null;
      double[] r = MapNow(bmp.Width, bmp.Height, 1590, 838, 310, 36, true, true);
      Rectangle src = new Rectangle(Rnd(r[0]), Rnd(r[1]), Rnd(r[2]), Rnd(r[3]));
      if (src.X < 0 || src.Y < 0 || src.Right > bmp.Width || src.Bottom > bmp.Height) return null;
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
# ---------- direction arrow over the game picture while following a route (2026-12-16) ----------
# A see-through window that takes no clicks and no focus, laid over the top middle of the game's play field (under the map name).
# It only draws what the page sends (direction, steps left, next map). Nothing is read from or sent to the game.
# If this part cannot be built on some PC, everything else still runs (no arrow there).
$script:ArrowOk = $false
try {
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
public class JArrowForm : Form {
  // WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST
  protected override CreateParams CreateParams { get { CreateParams p = base.CreateParams; p.ExStyle |= 0x00080000 | 0x00000020 | 0x00000080 | 0x08000000 | 0x00000008; return p; } }
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x0021) { m.Result = new IntPtr(3); return; }       // WM_MOUSEACTIVATE -> MA_NOACTIVATE
    if (m.Msg == 0x0084) { m.Result = new IntPtr(-1); return; }      // WM_NCHITTEST -> HTTRANSPARENT
    base.WndProc(ref m);
  }
}
public static class JArrow {
  [StructLayout(LayoutKind.Sequential)] struct PT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct SZ { public int W, H; }
  [StructLayout(LayoutKind.Sequential, Pack = 1)] struct BLEND { public byte Op, Flags, Alpha, Format; }
  [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dst, ref PT pos, ref SZ size, IntPtr src, ref PT srcPos, int key, ref BLEND b, int flags);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int idx);
  static JArrowForm form; static Thread th; static IntPtr hw = IntPtr.Zero;
  // rounded rectangle path (scroll parts of the teleport badge)
  static GraphicsPath Round(RectangleF b, float r) {
    GraphicsPath p = new GraphicsPath();
    p.AddArc(b.X, b.Y, 2 * r, 2 * r, 180, 90); p.AddArc(b.Right - 2 * r, b.Y, 2 * r, 2 * r, 270, 90);
    p.AddArc(b.Right - 2 * r, b.Bottom - 2 * r, 2 * r, 2 * r, 0, 90); p.AddArc(b.X, b.Bottom - 2 * r, 2 * r, 2 * r, 90, 90); p.CloseFigure();
    return p;
  }
  static bool shown;            // touched only on the window's own thread
  static string last = "";      // touched only by the caller (the server loop)
  public static string Err = "";  // last drawing problem, for checking
  public static int Drawn = 0;
  public static string SavePath = "";   // for checking only: also keep the last picture there
  public static bool Ready { get { return hw != IntPtr.Zero; } }
  public static IntPtr Handle { get { return hw; } }
  public static int ExStyle { get { return hw == IntPtr.Zero ? 0 : GetWindowLong(hw, -20); } }
  public static bool Start() {
    if (th != null) return Ready;
    ManualResetEvent ok = new ManualResetEvent(false);
    th = new Thread(delegate () {
      bool made = false;
      try {
        form = new JArrowForm();
        form.FormBorderStyle = FormBorderStyle.None; form.ShowInTaskbar = false; form.StartPosition = FormStartPosition.Manual;
        form.Bounds = new Rectangle(-32000, -32000, 8, 8);
        hw = form.Handle; made = true;
      } catch (Exception) { }
      ok.Set();
      if (made) { try { Application.Run(); } catch (Exception) { } }
    });
    th.IsBackground = true; th.SetApartmentState(ApartmentState.STA); th.Start();
    ok.WaitOne(5000);
    return Ready;
  }
  // cx: middle of the play field, top: just under the map name (screen pixels); k: game size (1 = 1927 wide)
  // mode 1: arrow turned deg degrees (0 right, 90 down, as on the game map), mode 2: standing on the door
  public static void Show(int cx, int top, double k, int mode, double deg, string big, string sub) {
    if (!Ready) return;
    string want = cx + "|" + top + "|" + Math.Round(k * 1000) + "|" + mode + "|" + Math.Round(deg) + "|" + big + "|" + sub;
    if (want == last) return;
    last = want;
    try { form.BeginInvoke(new MethodInvoker(delegate () { Draw(cx, top, k, mode, deg, big ?? "", sub ?? ""); })); } catch (Exception) { }
  }
  public static void Hide() {
    if (!Ready || last.Length == 0) return;
    last = "";
    try { form.BeginInvoke(new MethodInvoker(delegate () { if (shown) { ShowWindow(hw, 0); shown = false; } })); } catch (Exception) { }
  }
  static void Draw(int cx, int top, double k, int mode, double deg, string big, string sub) {
    try {
      float s = (float)Math.Max(0.6, Math.Min(2.2, k));
      using (Font fb = new Font("Malgun Gothic", 19f * s, FontStyle.Bold, GraphicsUnit.Pixel))
      using (Font fs = new Font("Malgun Gothic", 14f * s, FontStyle.Regular, GraphicsUnit.Pixel)) {
        SizeF tb, ts;
        using (Bitmap one = new Bitmap(1, 1)) using (Graphics g0 = Graphics.FromImage(one)) {
          g0.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
          tb = g0.MeasureString(big, fb); ts = sub.Length > 0 ? g0.MeasureString(sub, fs) : new SizeF(0, 0);
        }
        int pad = (int)Math.Round(10 * s), dia = (int)Math.Round(56 * s), gap = (int)Math.Round(10 * s);
        int tw = (int)Math.Ceiling(Math.Max(tb.Width, ts.Width));
        int W = pad + dia + gap + tw + pad, H = Math.Max(dia, (int)Math.Ceiling(tb.Height + ts.Height)) + 2 * pad;
        using (Bitmap bmp = new Bitmap(W, H, PixelFormat.Format32bppArgb)) {
          using (Graphics g = Graphics.FromImage(bmp)) {
            g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit; g.Clear(Color.Transparent);
            float r = 9 * s;
            using (GraphicsPath p = new GraphicsPath()) {
              RectangleF b = new RectangleF(1, 1, W - 2, H - 2);
              p.AddArc(b.X, b.Y, 2 * r, 2 * r, 180, 90); p.AddArc(b.Right - 2 * r, b.Y, 2 * r, 2 * r, 270, 90);
              p.AddArc(b.Right - 2 * r, b.Bottom - 2 * r, 2 * r, 2 * r, 0, 90); p.AddArc(b.X, b.Bottom - 2 * r, 2 * r, 2 * r, 90, 90); p.CloseFigure();
              using (SolidBrush br = new SolidBrush(Color.FromArgb(190, 12, 9, 5))) g.FillPath(br, p);
              using (Pen pe = new Pen(Color.FromArgb(230, 214, 170, 92), Math.Max(1f, 1.5f * s))) g.DrawPath(pe, p);
            }
            float ax = pad + dia / 2f, ay = H / 2f;
            using (SolidBrush br = new SolidBrush(Color.FromArgb(230, 30, 22, 12))) g.FillEllipse(br, ax - dia / 2f, ay - dia / 2f, dia, dia);
            using (Pen pe = new Pen(Color.FromArgb(220, 246, 220, 156), Math.Max(1f, 1.4f * s))) g.DrawEllipse(pe, ax - dia / 2f, ay - dia / 2f, dia, dia);
            if (mode == 1) {
              GraphicsState st = g.Save();
              g.TranslateTransform(ax, ay); g.RotateTransform((float)deg); g.ScaleTransform(s, s);
              PointF[] pts = { new PointF(-18, -7), new PointF(2, -7), new PointF(2, -16), new PointF(21, 0), new PointF(2, 16), new PointF(2, 7), new PointF(-18, 7) };
              using (SolidBrush br = new SolidBrush(Color.FromArgb(255, 255, 214, 102))) g.FillPolygon(br, pts);
              using (Pen pe = new Pen(Color.FromArgb(255, 70, 42, 10), 1.6f)) { pe.LineJoin = LineJoin.Round; g.DrawPolygon(pe, pts); }
              g.Restore(st);
            } else if (mode == 3 || mode == 4) {
              // 3: scroll (use a teleport scroll), 4: pin (pick a place on the world map); same gold as the arrow
              GraphicsState st = g.Save();
              g.TranslateTransform(ax, ay); g.ScaleTransform(s, s);
              using (SolidBrush br = new SolidBrush(Color.FromArgb(255, 255, 214, 102))) using (Pen pe = new Pen(Color.FromArgb(255, 70, 42, 10), 1.6f)) {
                pe.LineJoin = LineJoin.Round;
                if (mode == 3) {
                  foreach (RectangleF rc in new RectangleF[] { new RectangleF(-12, -9, 24, 18), new RectangleF(-18, -12, 7, 24), new RectangleF(11, -12, 7, 24) }) {
                    using (GraphicsPath p = Round(rc, rc.Width < 10 ? 3.5f : 1.5f)) { g.FillPath(br, p); g.DrawPath(pe, p); }
                  }
                  using (Pen pl = new Pen(Color.FromArgb(255, 70, 42, 10), 2f)) { pl.StartCap = LineCap.Round; pl.EndCap = LineCap.Round; g.DrawLine(pl, -7f, -3.5f, 7f, -3.5f); g.DrawLine(pl, -7f, 3.5f, 4f, 3.5f); }
                } else {
                  using (GraphicsPath p = new GraphicsPath()) {
                    p.AddBezier(0f, 17f, -3f, 10f, -10f, 4f, -10f, -4f);
                    p.AddArc(-10f, -14f, 20f, 20f, 180f, 180f);
                    p.AddBezier(10f, -4f, 10f, 4f, 3f, 10f, 0f, 17f);
                    p.CloseFigure(); g.FillPath(br, p); g.DrawPath(pe, p);
                  }
                  using (SolidBrush d = new SolidBrush(Color.FromArgb(255, 70, 42, 10))) g.FillEllipse(d, -3.8f, -8.3f, 7.6f, 7.6f);
                }
              }
              g.Restore(st);
            } else {
              using (Pen pe = new Pen(Color.FromArgb(255, 159, 232, 184), 3.5f * s)) g.DrawEllipse(pe, ax - 15 * s, ay - 15 * s, 30 * s, 30 * s);
              using (SolidBrush br = new SolidBrush(Color.FromArgb(255, 159, 232, 184))) g.FillEllipse(br, ax - 5 * s, ay - 5 * s, 10 * s, 10 * s);
            }
            float tx = pad + dia + gap, ty = (H - tb.Height - ts.Height) / 2f;
            using (SolidBrush br = new SolidBrush(Color.FromArgb(255, 248, 238, 216))) g.DrawString(big, fb, br, tx, ty);
            if (sub.Length > 0) { using (SolidBrush br = new SolidBrush(Color.FromArgb(255, 222, 182, 104))) g.DrawString(sub, fs, br, tx, ty + tb.Height); }
          }
          Push(bmp, cx - W / 2, top);
          Drawn++;
          if (SavePath.Length > 0) bmp.Save(SavePath, ImageFormat.Png);
        }
      }
    } catch (Exception e) { Err = e.Message; }
  }
  static void Push(Bitmap bmp, int x, int y) {
    IntPtr scr = GetDC(IntPtr.Zero), mem = CreateCompatibleDC(scr), hb = bmp.GetHbitmap(Color.FromArgb(0)), old = SelectObject(mem, hb);
    try {
      PT pos; pos.X = x; pos.Y = y; PT zero; zero.X = 0; zero.Y = 0; SZ size; size.W = bmp.Width; size.H = bmp.Height;
      BLEND bl; bl.Op = 0; bl.Flags = 0; bl.Alpha = 255; bl.Format = 1;           // AC_SRC_ALPHA
      if (!UpdateLayeredWindow(hw, scr, ref pos, ref size, mem, ref zero, 0, ref bl, 2)) Err = "update " + Marshal.GetLastWin32Error();  // ULW_ALPHA
      if (!shown) { ShowWindow(hw, 4); shown = true; }                             // SW_SHOWNOACTIVATE
      SetWindowPos(hw, new IntPtr(-1), 0, 0, 0, 0, 0x13);                          // stay on top, no move / size / activate
    } finally { SelectObject(mem, old); DeleteObject(hb); DeleteDC(mem); ReleaseDC(IntPtr.Zero, scr); }
  }
}
"@
$script:ArrowOk = $true
} catch { $script:ArrowOk = $false }
$script:Arrow = @{ on = $false; m = 1; a = 0.0; t = ''; s = ''; at = [DateTime]::MinValue }
$script:Stat = @{ hp = -1; mp = -1; xp = -1; ph = -1; pm = -1; open = $false; at = [DateTime]::MinValue; ok = [DateTime]::MinValue; job = 0; jobAt = [DateTime]::MinValue; wantJob = $false; diag = '' }
$script:Ocr = $null
$script:Push = ''

# text recognition that is built into Windows (Korean): PNG bytes -> text ('' when it cannot read or Windows has no Korean OCR)
function Invoke-Ocr([byte[]]$png) {
  try {
    if (-not $script:Ocr) {
      Add-Type -AssemblyName System.Runtime.WindowsRuntime
      $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
      $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
      $null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
      $m = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
      $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language 'ko'))
      if (-not $eng) { $script:Ocr = @{ eng = $null }; return '' }
      $script:Ocr = @{ eng = $eng; asTask = $m }
    }
    if (-not $script:Ocr.eng -or -not $png) { return '' }
    $wait = { param($op, [Type]$t) $task = $script:Ocr.asTask.MakeGenericMethod($t).Invoke($null, @($op)); if (-not $task.Wait(6000)) { throw 'timeout' }; $task.Result }
    $ms = New-Object IO.MemoryStream (, $png)
    $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
    $dec = & $wait ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $sb = & $wait ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = & $wait ($script:Ocr.eng.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
    return [string]$res.Text
  } catch { return '' }
}
# job sign on the status panel (one Chinese character) -> class id of jobs.json (1 warrior, 2 rogue, 3 mage, 4 poet); 0 when unsure.
# Uses the text recognition that is built into Windows; the digits are not read this way (it cannot read that font).
function Get-JobId($game) {
  try {
    $png = [JStat]::NameRow($game)
    if (-not $png) { return 0 }
    $map = @{ 0x528D = 1; 0x5263 = 1; 0x5292 = 1; 0x5251 = 1; 0x5200 = 2; 0x546A = 3; 0x5492 = 3; 0x4ED9 = 4 }
    foreach ($ch in (Invoke-Ocr $png).ToCharArray()) { $id = $map[[int]$ch]; if ($id) { return $id } }
  } catch { }
  return 0
}
# where the player is, for following a route (2026-12-15): the map name from the name strip (read again only when the strip changes)
# and the position from the status panel. Asked about once a second by the page while it guides; nothing is kept.
$script:Where = @{ game = [IntPtr]::Zero; name = ''; at = [DateTime]::MinValue }
function Get-Where {
  $w = $script:Where
  $g = $script:Dock.game
  if (-not [JWin]::Alive($g)) { $g = $w.game }
  if (-not [JWin]::Alive($g)) { $g = [JWin]::FindGame(); $w.game = $g }
  if ($g -eq [IntPtr]::Zero) { return '{"ok":false,"why":"nogame"}' }
  if ([JWin]::Min($g)) { return '{"ok":false,"why":"min"}' }
  $again = (-not $w.name) -and ((Get-Date) - $w.at).TotalSeconds -gt 3       # the last reading found no name: try the same picture again now and then
  $p = ([JStat]::Pos($g, $again)) -split ','
  if ($p.Count -ne 3) { return '{"ok":false,"why":"read"}' }
  if ($p[2] -eq '0') { $w.name = '' }
  elseif ([JStat]::Banner) {
    $png = [JStat]::Banner; [JStat]::Banner = $null
    $t = ((Invoke-Ocr $png) -split "`n")[0]
    $w.name = ($t -replace '[^\uAC00-\uD7A30-9A-Za-z\- ]', '').Trim(); $w.at = Get-Date
  }
  '{"ok":true,"x":' + [int]$p[0] + ',"y":' + [int]$p[1] + ',"map":"' + (ConvertTo-JsonText $w.name) + '"}'
}
# the arrow shows only while docked, the game (or our window) is in front, and the page asked for it within 15 seconds
function Update-Arrow {
  if (-not $script:ArrowOk) { return }
  $a = $script:Arrow; $d = $script:Dock
  $c = $null
  if ($a.on -and $d.docked -and ((Get-Date) - $a.at).TotalSeconds -lt 15 -and [JWin]::Alive($d.game) -and -not [JWin]::Min($d.game) -and [JWin]::InFront($d.hud, $d.game)) { $c = [JWin]::Client($d.game) }
  if (-not $c) { [JArrow]::Hide(); return }
  $f = [JStat]::FieldTop($c[2], $c[3], 50)      # the top middle of the play field, under the map name (x 734, y 50 on a 1927x1084 picture)
  [JArrow]::Show($c[0] + [int][Math]::Round($f[0]), $c[1] + [int][Math]::Round($f[1]), $f[2], $a.m, $a.a, $a.t, $a.s)
}
function Update-Stat {
  $d = $script:Dock; $s = $script:Stat; $now = Get-Date
  $every = 4; if ($s.open) { $every = 1 }          # while page 2 of the status window is open, look every second
  if (-not $d.docked -or ($now - $s.at).TotalSeconds -lt $every) { return }
  if (-not [JWin]::Alive($d.game) -or [JWin]::Min($d.game)) { return }
  $s.at = $now
  try {
    $p = ([JStat]::Read($d.game)) -split ','
    $s.diag = [JStat]::Diag                          # what the reading saw, for the page to tell when nothing could be read
    if ($p.Count -ge 3) { $s.hp = [long]$p[0]; $s.mp = [long]$p[1]; $s.xp = [long]$p[2]; $s.ok = $now }
    if ($p.Count -ge 5) {
      # pure HP / MP from page 2 of the status window (S, then Page Down); a digit the shapes did not settle goes to text recognition.
      # When that does not agree, the shapes' own reading stands if every digit was near some shape (PureAlt, as the Mac version does)
      $v = @([long]$p[3], [long]$p[4]); $s.open = ($v[0] -ne -1 -or $v[1] -ne -1)
      for ($i = 0; $i -lt 2; $i++) {
        if ($v[$i] -eq -2) {
          $f = -1; $png = [JStat]::PurePng[$i]
          if ($png) { $f = [JStat]::PureFix($i, (Invoke-Ocr $png)) }
          if ($f -lt 0) { $f = [JStat]::PureAlt[$i] }
          if ($f -lt 0) { $f = -3 }
          $v[$i] = $f
        }
      }
      $s.ph = $v[0]; $s.pm = $v[1]
    }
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
  # the item panel's place on the game picture, measured at 1927x1084; on windows of another shape it is placed the same way as the
  # status panel was found to be (until then: the game's 16:9 picture centred with bars around it, as the Mac version sees it)
  $r = [JStat]::MapNow($c[2], $c[3], 1468, 28, 426, 646, $true, $false)
  $k = $r[4]
  $X = $c[0] + [int][Math]::Round($r[0]); $Y = $c[1] + [int][Math]::Round($r[1])
  $W = [int][Math]::Round($r[2]); $H = [int][Math]::Round($r[3])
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
  $req = [Net.HttpWebRequest]::Create($(if ($remote.StartsWith('https://')) { $remote } else { $Source + $remote }))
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
  # official Discord posts: an extra, so a miss here does not count as a failed update (the copy that came with the program stays)
  $r = Sync-One $News 'discord.json' $etags -Json
  if ($r -eq 'new') { [void]$changed.Add('discord.json') }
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
        if ($script:Dock.docked -and ((Get-Date) - $s.ok).TotalSeconds -lt 20) { $more += ',"st":[' + $s.hp + ',' + $s.mp + ',' + $s.xp + ',' + $s.ph + ',' + $s.pm + '],"job":' + $s.job }
        if ($script:Dock.docked -and $s.diag) { $more += ',"sd":"' + (ConvertTo-JsonText $s.diag) + '"' }     # why nothing was read (code,width,height,way)
        if ($script:Push) { $more += ',"ask":"' + (ConvertTo-JsonText $script:Push) + '"'; $script:Push = '' }
        Send-Text $ctx ('{"ok":true,"docked":' + $script:Dock.docked.ToString().ToLower() + ',"k":' + $kk + $more + '}'); return
      }
      '/api/where' { Send-Text $ctx (Get-Where); return }     # map name and position on the game screen, for following a route
      '/api/arrow' {      # direction arrow over the game picture while following a route (on=0 hides it)
        $q = $req.QueryString; $a = $script:Arrow
        if ($q['on'] -eq '1' -and $script:ArrowOk) {
          $a.m = 1; if ($q['m'] -eq 'here') { $a.m = 2 } elseif ($q['m'] -eq 'tp') { $a.m = 3 } elseif ($q['m'] -eq 'map') { $a.m = 4 }      # tp: use a teleport scroll, map: pick on the world map
          $n = 0.0
          if ([double]::TryParse([string]$q['a'], [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$n)) { $a.a = $n }
          $t = [string](Get-Q $req 't'); $u = [string](Get-Q $req 's')
          if ($t.Length -gt 40) { $t = $t.Substring(0, 40) }
          if ($u.Length -gt 40) { $u = $u.Substring(0, 40) }
          $a.t = $t; $a.s = $u; $a.on = $true; $a.at = Get-Date
          if (-not [JArrow]::Ready) { [void][JArrow]::Start() }
        } else { $a.on = $false }
        try { Update-Arrow } catch {}
        Send-Text $ctx ('{"ok":' + $script:ArrowOk.ToString().ToLower() + '}'); return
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

# Open the local server. The default port can be blocked on some PCs (a reserved
# range such as Hyper-V/WSL), so if it will not bind, fall back to other ports.
# A bind failure where our own instance already answers means "already running":
# bring that window forward and leave.
$listener = $null
$portList = @($Port, 37600, 28344, 19677, 58211, 61099) | Select-Object -Unique
foreach ($cand in $portList) {
  $candBase = "http://localhost:$cand/"
  $l = New-Object Net.HttpListener
  $l.Prefixes.Add($candBase)
  $ok = $false; $why = 0
  try { $l.Start(); $ok = $true } catch { try { $why = $_.Exception.InnerException.NativeErrorCode } catch {} }
  if ($ok) { $listener = $l; $script:Port = $cand; $script:Base = $candBase; break }
  # 32: some other program holds the port, so nothing there answers us. Asking anyway waited about 24 s for the connection to time
  # out before the next port was tried (2026-12-28, a PC whose 47600 was held). Our own copy already running gives 183 instead.
  if ($why -ne 32) {
    try {
      $wc = New-Object Net.WebClient
      $wc.Headers['X-Jarvis'] = '1'
      if ($wc.DownloadString($candBase + 'api/ping') -match '"ok":true') {
        try { [void]$wc.DownloadString($candBase + 'api/show') } catch {}
        exit 0
      }
    } catch {}
  }
  try { $l.Close() } catch {}
}
if (-not $listener) { throw 'Baram Jarvis could not open a local port.' }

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
    try { Update-Arrow } catch {}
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
