param(
    [ValidateSet('deepseek-chat', 'qwen')]
    [string]$Model = 'deepseek-chat',
    [ValidateRange(1024, 65535)]
    [int]$Port = 8797
)

$token = Read-Host '致远一号 API 密钥（输入时隐藏）' -AsSecureString
if ($token.Length -eq 0) { throw '请使用已发放的 API 密钥。' }
$previousUrl = $env:QIZAO_MODEL_URL
$previousModel = $env:QIZAO_MODEL_NAME
$previousKey = $env:QIZAO_MODEL_KEY
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($token)
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    $env:QIZAO_MODEL_URL = 'https://models.sjtu.edu.cn/api/v1/chat/completions'
    $env:QIZAO_MODEL_NAME = $Model
    $env:QIZAO_MODEL_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    Write-Host "工作台 http://127.0.0.1:$Port/"
    python -X utf8 -m qizao.server --port $Port
    if ($LASTEXITCODE -ne 0) { throw '工作台启动失败。' }
}
finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $token.Dispose()
    $env:QIZAO_MODEL_URL = $previousUrl
    $env:QIZAO_MODEL_NAME = $previousModel
    $env:QIZAO_MODEL_KEY = $previousKey
    Pop-Location
}
