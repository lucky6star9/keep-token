# 在独立沙箱里测试插件，不会碰到你正在使用的 magpie、Agent 和登录信息。
param(
  [string]$Magpie = "magpie",
  [string]$PluginPath = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command $Magpie -ErrorAction SilentlyContinue)) {
  Write-Error "找不到 magpie 命令。请先安装 magpie，或用 -Magpie 指定可执行文件路径。"
  exit 1
}

$sandbox = Join-Path ([System.IO.Path]::GetTempPath()) ("magpie-sandbox-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Path $sandbox -Force | Out-Null

$names = @("HOME", "USERPROFILE", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "MAGPIE_ADDR")
$saved = @{}
foreach ($name in $names) {
  $saved[$name] = [Environment]::GetEnvironmentVariable($name, "Process")
}

try {
  $env:HOME = $sandbox
  $env:USERPROFILE = $sandbox
  $env:XDG_CONFIG_HOME = Join-Path $sandbox ".config"
  $env:XDG_CACHE_HOME = Join-Path $sandbox ".cache"
  $env:MAGPIE_ADDR = "127.0.0.1:3499"

  Write-Host "沙箱目录: $sandbox"

  Write-Host "`n== magpie plugin add =="
  & $Magpie plugin add $PluginPath

  Write-Host "`n== magpie plugin (json) =="
  & $Magpie plugin --json

  Write-Host "`n== magpie quota =="
  & $Magpie quota
}
finally {
  foreach ($name in $names) {
    [Environment]::SetEnvironmentVariable($name, $saved[$name], "Process")
  }
  Write-Host "`n沙箱目录保留在: $sandbox （确认无误后可手动删除）"
}