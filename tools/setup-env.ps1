$taskRoot = Split-Path -Parent $PSScriptRoot
$taskEnv = Join-Path $taskRoot '.env'
function New-LabSecret {
    $taskBytes = New-Object byte[] 32
    $taskRandom = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $taskRandom.GetBytes($taskBytes) } finally { $taskRandom.Dispose() }
    return [Convert]::ToBase64String($taskBytes)
}
$taskEncoding = [System.Text.UTF8Encoding]::new($false)
if (Test-Path -LiteralPath $taskEnv) {
    $taskEntries = Select-String -LiteralPath $taskEnv -Pattern '^[ \t]*REALTIME_SERVICE_SECRET='
    $taskLast = $taskEntries | Select-Object -Last 1
    if ($taskLast -and ($taskLast.Line -replace '^[ \t]*REALTIME_SERVICE_SECRET=', '').Trim()) {
        Write-Output '.env already exists; unchanged.'
    } else {
        [System.IO.File]::AppendAllText($taskEnv, "`nREALTIME_SERVICE_SECRET=$(New-LabSecret)`n", $taskEncoding)
        Write-Output 'REALTIME_SERVICE_SECRET added to .env.'
    }
    exit 0
}
$taskLines = @(
    'DB_NAME=students',
    'DB_USER=students',
    ('DB_PASSWORD=' + (New-LabSecret)),
    ('JWT_SECRET=' + (New-LabSecret)),
    ('REALTIME_SERVICE_SECRET=' + (New-LabSecret)),
    'JWT_ISSUER=students-lab',
    'ACCESS_TOKEN_SECONDS=900',
    'REFRESH_TOKEN_SECONDS=604800',
    'ADMIN_USERNAME=admin',
    'ADMIN_EMAIL=admin@students.local',
    ('ADMIN_PASSWORD=' + (New-LabSecret)),
    'API_PORT=8000',
    'FRONTEND_PORT=8080',
    'DEV_API_TARGET=http://127.0.0.1:8000',
    'QDRANT_URL=http://127.0.0.1:6333',
    'QDRANT_COLLECTION=vyazma_baraholka',
    'OLLAMA_URL=http://127.0.0.1:11434',
    'RAG_EMBED_PROVIDER=ollama',
    'RAG_LLM_PROVIDER=ollama',
    'RAG_EMBED_MODEL=bge-m3',
    'RAG_LLM_MODEL=qwen2.5:7b',
    'RAG_VISION_MODEL=qwen2.5vl:3b',
    'RAG_EXPORT_PATH=./rag-data/vyazma_baraholka.json'
)
[System.IO.File]::WriteAllLines($taskEnv, $taskLines, $taskEncoding)
Write-Output (
    '.env created. Administrator login and password are in ' +
    'ADMIN_USERNAME and ADMIN_PASSWORD.'
)
