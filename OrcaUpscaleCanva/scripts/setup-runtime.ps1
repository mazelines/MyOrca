[CmdletBinding()]
param(
    [string]$RuntimeRoot = (Join-Path $env:LOCALAPPDATA 'OrcaUpscaleCanva'),
    [switch]$Repair
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$global:OutputEncoding = [Console]::OutputEncoding

if (-not [Environment]::Is64BitProcess -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {
    throw 'UpscaleCanva requires Windows x64 and 64-bit PowerShell.'
}

$scriptDir = $PSScriptRoot
$runtimeRootFull = [IO.Path]::GetFullPath($RuntimeRoot)
if ($runtimeRootFull.StartsWith('\\')) {
    throw 'RuntimeRoot must be a local writable folder.'
}

function Get-RuntimePath([string]$Rel) {
    $resolved = [IO.Path]::GetFullPath((Join-Path $runtimeRootFull $Rel))
    if (-not $resolved.StartsWith($runtimeRootFull.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw "Runtime path escaped root: $Rel"
    }
    return $resolved
}

function Invoke-Checked([string]$Exe, [string[]]$CommandArgs, [string]$Label) {
    $prev = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        & $Exe @CommandArgs 2>&1 | ForEach-Object { Write-Host $_ }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prev
    }
    if ($code -ne 0) {
        throw "$Label failed (exit $code)."
    }
}

function Get-VerifiedFile([string]$Url, [string]$RelPath, [string]$Sha256) {
    $dest = Get-RuntimePath $RelPath
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
    if ((Test-Path -LiteralPath $dest) -and (Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -eq $Sha256) {
        return $dest
    }
    $partial = "$dest.partial"
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        try {
            Write-Host "Downloading $(Split-Path -Leaf $dest) (attempt $attempt/3)..."
            $client = New-Object Net.WebClient
            try { $client.DownloadFile($Url, $partial) } finally { $client.Dispose() }
            if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $Sha256) {
                Remove-Item -LiteralPath $partial -Force -ErrorAction SilentlyContinue
                throw "SHA256 verification failed for $Url"
            }
            Move-Item -LiteralPath $partial -Destination $dest -Force
            return $dest
        } catch {
            Remove-Item -LiteralPath $partial -Force -ErrorAction SilentlyContinue
            if ($attempt -eq 3) { throw }
            Start-Sleep -Seconds 2
        }
    }
}

foreach ($dir in @('models', 'downloads', 'logs', 'runtime', 'runtime/temp', '.cache/uv', '.cache/pip')) {
    New-Item -ItemType Directory -Force -Path (Get-RuntimePath $dir) | Out-Null
}

$env:UV_PYTHON_INSTALL_DIR = Get-RuntimePath 'runtime/python'
$env:UV_CACHE_DIR = Get-RuntimePath '.cache/uv'
$env:UV_PYTHON_INSTALL_BIN = '0'
$env:UV_PYTHON_INSTALL_REGISTRY = '0'
$env:UV_PYTHON_NO_REGISTRY = '1'
$env:PIP_CACHE_DIR = Get-RuntimePath '.cache/pip'
$env:PYTHONNOUSERSITE = '1'
$env:PYTHONUTF8 = '1'

$lock = $null
try {
    $lock = [IO.File]::Open((Get-RuntimePath 'runtime/setup.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    Write-Host "Orca UpscaleCanva runtime setup -> $runtimeRootFull"

    if (-not (Test-Path -LiteralPath (Join-Path $env:SystemRoot 'System32/nvcuda.dll'))) {
        throw 'NVIDIA CUDA driver (nvcuda.dll) not found. Install the NVIDIA graphics driver and restart Windows.'
    }

    $manifest = Get-Content -LiteralPath (Join-Path $scriptDir 'runtime-manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json

    Write-Host '[1/4] Preparing uv...'
    $uvDir = Get-RuntimePath $manifest.uv.directory
    $uvExe = Join-Path $uvDir $manifest.uv.executable
    $uvStamp = Join-Path $uvDir '.sha256'
    if (-not (Test-Path -LiteralPath $uvExe) -or -not (Test-Path -LiteralPath $uvStamp) -or (Get-Content -LiteralPath $uvStamp -Raw).Trim() -ne $manifest.uv.sha256) {
        $archive = Get-VerifiedFile $manifest.uv.url ('downloads/' + $manifest.uv.sha256 + '.zip') $manifest.uv.sha256
        $staging = Get-RuntimePath ('runtime/staging/' + [guid]::NewGuid().ToString('N'))
        Expand-Archive -LiteralPath $archive -DestinationPath $staging -Force
        if (Test-Path -LiteralPath $uvDir) { Remove-Item -LiteralPath $uvDir -Recurse -Force }
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $uvDir) | Out-Null
        Move-Item -LiteralPath $staging -Destination $uvDir
        [IO.File]::WriteAllText($uvStamp, $manifest.uv.sha256)
    }

    $python = Get-RuntimePath '.venv/Scripts/python.exe'
    $pythonReady = $false
    if (-not $Repair -and (Test-Path -LiteralPath $python)) {
        try {
            $ver = & $python -c 'import sys; print(sys.version.split()[0])' 2>$null
            $pythonReady = ($LASTEXITCODE -eq 0 -and $ver -eq $manifest.python)
        } catch {
            $pythonReady = $false
        }
    }

    $drive = New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($runtimeRootFull))
    if (-not $pythonReady -and $drive.AvailableFreeSpace -lt 8GB) {
        throw 'At least 8 GB of free disk space is required for Python + CUDA PyTorch + Real-ESRGAN models.'
    }

    Write-Host '[2/4] Preparing Python 3.10 and virtual environment...'
    if (-not $pythonReady) {
        if (Test-Path -LiteralPath (Get-RuntimePath '.venv')) {
            $backup = Get-RuntimePath ('runtime/backups/venv-' + [guid]::NewGuid().ToString('N'))
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backup) | Out-Null
            Move-Item -LiteralPath (Get-RuntimePath '.venv') -Destination $backup
        }
        Invoke-Checked $uvExe @('python', 'install', $manifest.python, '--no-bin', '--no-registry') 'Python download'
        Invoke-Checked $uvExe @('venv', '--python', $manifest.python, '--managed-python', '--seed', (Get-RuntimePath '.venv')) 'Virtual environment creation'
    }

    Write-Host '[3/4] Installing CUDA PyTorch and image processing dependencies...'
    Invoke-Checked $uvExe @('pip', 'install', '--python', $python, '-r', (Join-Path $scriptDir 'requirements-torch.txt')) 'CUDA PyTorch install'
    Invoke-Checked $uvExe @('pip', 'install', '--python', $python, '-r', (Join-Path $scriptDir 'requirements.txt')) 'Python dependencies install'

    Write-Host '[4/4] Verifying Real-ESRGAN models and CUDA inference...'
    foreach ($model in $manifest.models) {
        Get-VerifiedFile $model.url $model.file $model.sha256 | Out-Null
    }
    Invoke-Checked $python @('-X', 'utf8', (Join-Path $scriptDir 'diagnostics.py'), '--models-dir', (Get-RuntimePath 'models')) 'CUDA validation'
    Write-Host 'UpscaleCanva runtime setup complete.'
} finally {
    if ($lock) { $lock.Dispose() }
}
