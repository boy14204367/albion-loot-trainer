param(
  [int]$Port = 8765,
  [switch]$OpenBrowser
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
if (-not $root.EndsWith("\")) { $root = $root + "\" }

$mimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".mjs"  = "application/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".csv"  = "text/csv; charset=utf-8"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".jpeg" = "image/jpeg"
  ".gif"  = "image/gif"
  ".webp" = "image/webp"
  ".svg"  = "image/svg+xml"
  ".wav"  = "audio/wav"
  ".ico"  = "image/x-icon"
}

$listener = New-Object System.Net.HttpListener
$boundPort = $null
for ($tryPort = $Port; $tryPort -lt ($Port + 20); $tryPort++) {
  try {
    $listener.Prefixes.Clear()
    $listener.Prefixes.Add("http://localhost:$tryPort/")
    $listener.Start()
    $boundPort = $tryPort
    break
  } catch {
    $listener.Close()
    $listener = New-Object System.Net.HttpListener
  }
}

if ($null -eq $boundPort) {
  Write-Error "Failed to bind any local port in range $Port..$($Port + 19)."
  exit 1
}

$url = "http://localhost:$boundPort/index.html"
Write-Host "Albion Loot Trainer running at $url"
Write-Host "Keep this window open while playing. Press Ctrl+C or close this window to stop."

if ($OpenBrowser) {
  Start-Process $url
}

try {
  while ($listener.IsListening) {
    $context = $listener.GetContext()
    $req = $context.Request
    $res = $context.Response
    try {
      $relPath = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath.TrimStart("/"))
      if ([string]::IsNullOrWhiteSpace($relPath)) { $relPath = "index.html" }
      $relPath = $relPath -replace "/", "\"
      $fullPath = [System.IO.Path]::GetFullPath((Join-Path $root $relPath))

      if (-not $fullPath.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
        $res.StatusCode = 404
        $bytes = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found")
        $res.ContentType = "text/plain; charset=utf-8"
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      } else {
        $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
        $res.ContentType = if ($mimeTypes.ContainsKey($ext)) { $mimeTypes[$ext] } else { "application/octet-stream" }
        if (@(".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".wav", ".ico") -contains $ext) {
          $res.AddHeader("Cache-Control", "public, max-age=86400")
        } else {
          $res.AddHeader("Cache-Control", "no-cache")
        }
        $bytes = [System.IO.File]::ReadAllBytes($fullPath)
        $res.StatusCode = 200
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      }
    } catch {
      $res.StatusCode = 500
    } finally {
      $res.OutputStream.Close()
    }
  }
} finally {
  $listener.Stop()
  $listener.Close()
}
