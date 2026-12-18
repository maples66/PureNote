# 素笺 / PureNote 移动端 Android（arm64）一键打包脚本
# 在你的普通终端（非沙箱）里运行：会自动 cargo/gradle 构建、用 debug 证书签名、输出到交付目录并打印 SHA256。
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File .\build-android.ps1
[CmdletBinding()]
param(
  [string]$AppDir = "C:\Users\Administrator\Desktop\PureNote\app",
  [string]$OutDir = "C:\Users\Administrator\Desktop\sujian_delivery",
  [string]$Name = "PureNote_0.1.0_arm64-release-signed"
)

$ErrorActionPreference = "Stop"
$env:ANDROID_HOME = "C:\Users\Administrator\AppData\Local\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$javaCmd = (Get-Command java -ErrorAction SilentlyContinue).Source
if ($javaCmd) { $env:JAVA_HOME = Split-Path (Split-Path $javaCmd) }
$env:PATH = "$env:PATH;$env:USERPROFILE\.cargo\bin"

if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir -Force | Out-Null }

Write-Host "== [1/3] tauri android build (release apk) ==" -ForegroundColor Cyan
Push-Location $AppDir
try {
  $start = Get-Date
  cmd /c "npx tauri android build --apk --target aarch64 2>&1"
  if ($LASTEXITCODE -ne 0) { throw "tauri android build failed (exit $LASTEXITCODE)" }
} finally { Pop-Location }

Write-Host "== [2/3] 定位未签名 APK ==" -ForegroundColor Cyan
$unsigned = Get-ChildItem -Recurse (Join-Path $AppDir "src-tauri\gen\android\app\build\outputs\apk") -Filter "*-release-unsigned.apk" |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $unsigned) { throw "未找到 release-unsigned.apk" }
if ($unsigned.LastWriteTime -lt $start) { throw "APK 非本次构建产物（stale），中止" }
Write-Host ("  unsigned: " + $unsigned.FullName) -ForegroundColor DarkGray

Write-Host "== [3/3] apksigner 签名 ==" -ForegroundColor Cyan
$apksigner = "C:\Users\Administrator\AppData\Local\Android\Sdk\build-tools\36.0.0\apksigner.bat"
$ks = "$env:USERPROFILE\.android\debug.keystore"
$dst = Join-Path $OutDir "$Name.apk"
cmd /c "`"$apksigner`" sign --ks `"$ks`" --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android --out `"$dst`" `"$($unsigned.FullName)`" 2>&1"
if ($LASTEXITCODE -ne 0) { throw "apksigner failed (exit $LASTEXITCODE)" }

$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $dst).Hash
$mb = [math]::Round((Get-Item -LiteralPath $dst).Length / 1MB, 2)
Write-Host ""
Write-Host "完成" -ForegroundColor Green
Write-Host ("  输出: " + $dst) -ForegroundColor Cyan
Write-Host ("  大小: {0} MB" -f $mb)
Write-Host ("  SHA256: " + $hash)
