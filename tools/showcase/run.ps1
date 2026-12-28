<#
.SYNOPSIS
  Reproducible one-command pipeline to re-capture and re-render the Oryven Showcase Trailer.
.USAGE
  .\tools\showcase\run.ps1 -Url "http://127.0.0.1:8091"
#>
param(
  [string]$Url = "http://127.0.0.1:8091",
  [switch]$SkipCapture
)

$ErrorActionPreference = "Stop"

if (-not $SkipCapture) {
  Write-Host "==> [1/2] Capturing live desktop & mobile UI scenes from $Url ..." -ForegroundColor Cyan
  node (Join-Path $PSScriptRoot "capture.cjs") --url $Url
  if ($LASTEXITCODE -ne 0) { throw "Capture failed with exit code $LASTEXITCODE" }
}

Write-Host "==> [2/2] Rendering 1920x1080 60fps trailer, captions, SRT, audio master & QA frames ..." -ForegroundColor Cyan
python (Join-Path $PSScriptRoot "render.py")
if ($LASTEXITCODE -ne 0) { throw "Render failed with exit code $LASTEXITCODE" }

Write-Host "==> Deliverables ready in tools/showcase/output/" -ForegroundColor Green
Get-ChildItem (Join-Path $PSScriptRoot "output") -File | Select-Object Name, Length
