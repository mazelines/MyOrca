# Optional local fallback. Run once, separately from the editor.
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'OrcaImageSmartEditor'
$venv = Join-Path $root 'cutout'
$python = Join-Path $venv 'Scripts/python.exe'
$model = Join-Path $root 'birefnet-v2-lite.onnx'
$expected = '08a79f86414a7807655ac9e36d89db81aedc0f4e947349a5d8171bfb4a513f5f'
$url = 'https://huggingface.co/ZhengPeng7/BiRefNet-V2_lite-DIS5K/resolve/d7cd1a5619e74af544957590039dcc3268f68eab/onnx/model_uint8.onnx'
if (!(Test-Path -LiteralPath $python)) {
    uv venv --python 3.12 $venv
    if ($LASTEXITCODE) { throw 'Could not create the local Python environment.' }
}
uv pip install --python $python --only-binary :all: onnxruntime==1.23.2 numpy==2.3.5 pillow==12.2.0
if ($LASTEXITCODE) { throw 'Could not prepare ONNX Runtime.' }
if (!(Test-Path -LiteralPath $model) -or (Get-FileHash -LiteralPath $model).Hash -ne $expected) {
    $part = Join-Path $root ([guid]::NewGuid().ToString() + '.part')
    try {
        curl.exe --fail --silent --show-error --location --proto '=https' --output $part $url
        if ($LASTEXITCODE -or (Get-FileHash -LiteralPath $part).Hash -ne $expected) { throw 'Model download or verification failed.' }
        Move-Item -LiteralPath $part -Destination $model -Force
    } finally {
        if (Test-Path -LiteralPath $part) { Remove-Item -LiteralPath $part }
    }
}
Write-Output 'ImageSmartEditor local background removal is ready.'
