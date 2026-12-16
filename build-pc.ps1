# 素笺 / PureNote —— PC（Windows x64 NSIS）一键打包脚本
# 自动补齐 node / cargo 的 PATH，执行 tauri build，把安装包按“版本+日期”复制重命名到输出目录并打印 SHA256。
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File .\build-pc.ps1
#   或： .\build-pc.ps1 -Name "素笺-Setup-0.1.0-win-x64"
[CmdletBinding()]
param(
  [string]$AppDir = "C:\Users\Administrator\Desktop\PureNote\app",
  [string]$OutDir = "C:\Users\Administrator\Desktop\sujian_delivery",
  [string]$Name = "",
  [string]$Target = "x86_64-pc-windows-msvc"
)

$ErrorActionPreference = "Stop"

function Add-ToPath([string]$dir) {
  if ($dir -and (Test-Path $dir) -and (($env:PATH -split ";") -notcontains $dir)) {
    $env:PATH = "$dir;$env:PATH"
    Write-Host "  + PATH: $dir" -ForegroundColor DarkGray
  }
}

function Ensure-Tool([string]$cmd, [string[]]$candidateDirs, [string]$hint) {
  if (Get-Command $cmd -ErrorAction SilentlyContinue) { return }
  foreach ($d in $candidateDirs) {
    if ((Test-Path (Join-Path $d "$cmd.exe")) -or (Test-Path (Join-Path $d "$cmd.cmd"))) { Add-ToPath $d; break }
  }
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "找不到 '$cmd'。$hint" }
}

Write-Host "== 素笺 PC 打包 ==" -ForegroundColor Cyan

if (-not (Test-Path (Join-Path $AppDir "src-tauri\tauri.conf.json"))) {
  throw "AppDir 不对，未找到 src-tauri\tauri.conf.json：$AppDir"
}
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir -Force | Out-Null }

Write-Host "[1/4] 检查工具链 ..." -ForegroundColor Yellow
$nodeDirs = @(
  "$env:USERPROFILE\.qwenworkcn\bin\node",
  "$env:ProgramFiles\nodejs",
  "${env:ProgramFiles(x86)}\nodejs"
)
Ensure-Tool "npx" $nodeDirs "No node found. Install Node.js LTS from https://nodejs.org/ and tick Add to PATH."
Ensure-Tool "cargo" @("$env:USERPROFILE\.cargo\bin", "$env:ProgramFiles\Rust\bin") "No cargo found. Install Rust from https://rustup.rs/"
Write-Host ("  node: " + (& node -v)) -ForegroundColor DarkGray
Write-Host ("  cargo: " + (& cargo --version)) -ForegroundColor DarkGray

$targets = (& rustup target list --installed) 2>$null
if ($LASTEXITCODE -eq 0 -and $targets -notcontains $Target) {
  Write-Host "  rustup target add $Target" -ForegroundColor DarkGray
  & rustup target add $Target
}

$conf = Get-Content (Join-Path $AppDir "src-tauri\tauri.conf.json") -Raw | ConvertFrom-Json
$version = $conf.version

Write-Host "[2/4] 开始打包（首次较慢，请耐心）..." -ForegroundColor Yellow
Push-Location $AppDir
try {
  $tauriCmd = Join-Path $AppDir "node_modules\.bin\tauri.cmd"
  if (Test-Path $tauriCmd) {
    & $tauriCmd build --target $Target --bundles nsis
  } else {
    & npx tauri build --target $Target --bundles nsis
  }
  if ($LASTEXITCODE -ne 0) { throw "tauri build failed, exit code $LASTEXITCODE" }
}
finally { Pop-Location }

Write-Host "[3/4] 定位安装包 ..." -ForegroundColor Yellow
$bundleDir = Join-Path $AppDir "src-tauri\target\$Target\release\bundle\nsis"
$src = Get-ChildItem -Path $bundleDir -Filter "*-setup.exe" -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $src) { throw "未找到安装包，检查目录：$bundleDir" }

Write-Host "[4/4] 复制并重命名 ..." -ForegroundColor Yellow
if ([string]::IsNullOrWhiteSpace($Name)) {
  $Name = "PureNote-Setup-$version-$(Get-Date -Format 'yyyyMMdd-HHmm')"
}
$dst = Join-Path $OutDir "$Name.exe"
Copy-Item -LiteralPath $src.FullName -Destination $dst -Force
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $dst).Hash
$mb = [math]::Round((Get-Item -LiteralPath $dst).Length / 1MB, 2)

Write-Host ""
Write-Host "打包完成" -ForegroundColor Green
Write-Host ("  产物: " + $dst) -ForegroundColor Cyan
Write-Host ("  大小: {0} MB" -f $mb)
Write-Host ("  SHA256: " + $hash)
