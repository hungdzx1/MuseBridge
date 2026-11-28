$ErrorActionPreference = "Stop"

$Root = "C:\Users\admin\Documents\CODE\MuseBridge"
$Exe = Join-Path $Root "target\debug\muse-bridge-server.exe"
$TestDir = Join-Path $Root "data\test_run"
if (Test-Path $TestDir) { Remove-Item -Recurse -Force $TestDir }
New-Item -ItemType Directory -Force -Path $TestDir | Out-Null

$Port = 18088
$Base = "http://127.0.0.1:$Port"
$Token = "test_super_secret_bridge_token_32chars_ok"

function Start-Bridge {
    $env:HOST = "127.0.0.1"
    $env:PORT = "$Port"
    $env:PUBLIC_BASE_URL = $Base
    $env:MUSE_BRIDGE_TOKEN = $Token
    $env:DATABASE_PATH = Join-Path $TestDir "bridge.db"
    $env:STORAGE_BACKEND = "local"
    $env:LOCAL_STORAGE_DIR = Join-Path $TestDir "files"
    $p = Start-Process -FilePath $Exe -PassThru -WindowStyle Hidden
    Start-Sleep -Milliseconds 900
    return $p
}

$Headers = @{ Authorization = "Bearer $Token" }
$proc = Start-Bridge

try {
    # 1. GET /healthz (no token)
    $h = Invoke-RestMethod -Uri "$Base/healthz" -Method Get
    if (-not $h.ok) { throw "Step 1 failed: healthz not ok" }
    Write-Host "[PASS 1/9] GET /healthz -> ok=true"

    # Bonus: GET /muse-bootstrap.md (no token)
    $boot = Invoke-RestMethod -Uri "$Base/muse-bootstrap.md" -Method Get
    if ($boot -notmatch [regex]::Escape($Base)) { throw "Bootstrap missing base URL" }
    Write-Host "[PASS Bonus] GET /muse-bootstrap.md contains PUBLIC_BASE_URL"

    # 2. POST /commands with valid token -> 201 pending
    $createBody = @{ text = "remake video test"; source = "acceptance-script" } | ConvertTo-Json
    $created = Invoke-RestMethod -Uri "$Base/commands" -Method Post -Headers $Headers -ContentType "application/json" -Body $createBody
    if ($created.status -ne "pending") { throw "Step 2 failed: status != pending" }
    $cmdId = $created.id
    Write-Host "[PASS 2/9] POST /commands -> id=$cmdId, status=pending"

    # 3. GET /commands?status=pending -> contains created command at index 0
    $pending = Invoke-RestMethod -Uri "$Base/commands?status=pending" -Method Get -Headers $Headers
    if ($pending.commands.Count -lt 1 -or $pending.commands[0].id -ne $cmdId) { throw "Step 3 failed" }
    Write-Host "[PASS 3/9] GET /commands?status=pending -> FIFO contains $cmdId"

    # 4. Missing/wrong token -> 401
    $got401 = $false
    try {
        Invoke-RestMethod -Uri "$Base/commands?status=pending" -Method Get
    } catch {
        if ($_.Exception.Response.StatusCode.value__ -eq 401) { $got401 = $true }
    }
    if (-not $got401) { throw "Step 4 failed: expected 401" }
    Write-Host "[PASS 4/9] Unauthorized request -> 401"

    # 5. Claim once -> processing; Claim twice -> 409; pending list empty
    $claimed = Invoke-RestMethod -Uri "$Base/commands/$cmdId/claim" -Method Post -Headers $Headers
    if ($claimed.status -ne "processing") { throw "Step 5a failed" }
    $got409 = $false
    try {
        Invoke-RestMethod -Uri "$Base/commands/$cmdId/claim" -Method Post -Headers $Headers
    } catch {
        if ($_.Exception.Response.StatusCode.value__ -eq 409) { $got409 = $true }
    }
    if (-not $got409) { throw "Step 5b failed: expected 409 on double claim" }
    $pendingAfter = Invoke-RestMethod -Uri "$Base/commands?status=pending" -Method Get -Headers $Headers
    if ($pendingAfter.commands.Count -ne 0) { throw "Step 5c failed: pending should be empty" }
    Write-Host "[PASS 5/9] Claim atomic -> processing, 2nd claim -> 409, pending empty"

    # 6. Upload URL + PUT bytes
    $sampleBytes = [System.Text.Encoding]::UTF8.GetBytes("FAKE_MP4_BINARY_PAYLOAD_1234567890_OK")
    $upReq = @{ filename = "result.mp4"; content_type = "video/mp4"; size = $sampleBytes.Length; direction = "output" } | ConvertTo-Json
    $upRes = Invoke-RestMethod -Uri "$Base/commands/$cmdId/upload-url" -Method Post -Headers $Headers -ContentType "application/json" -Body $upReq
    if (-not $upRes.upload_url) { throw "Step 6a failed: missing upload_url" }
    $putRes = Invoke-WebRequest -UseBasicParsing -Uri $upRes.upload_url -Method Put -Body $sampleBytes -ContentType "video/mp4"
    if ($putRes.StatusCode -ne 200) { throw "Step 6b failed: PUT returned $($putRes.StatusCode)" }
    Write-Host "[PASS 6/9] POST /upload-url + PUT file -> 200 OK"

    # 7. Submit result -> done + files[0].download_url
    $resBody = @{ status = "done"; result = "xong" } | ConvertTo-Json
    $doneCmd = Invoke-RestMethod -Uri "$Base/commands/$cmdId/result" -Method Post -Headers $Headers -ContentType "application/json" -Body $resBody
    if ($doneCmd.status -ne "done" -or $doneCmd.files.Count -lt 1 -or -not $doneCmd.files[0].download_url) {
        throw "Step 7 failed"
    }
    Write-Host "[PASS 7/9] POST /result -> status=done, download_url present"

    # 8. Download bytes match 100% + tampered URL -> 403
    $dlResp = Invoke-WebRequest -UseBasicParsing -Uri $doneCmd.files[0].download_url -Method Get
    $dlBytes = $dlResp.Content
    if ([System.Text.Encoding]::UTF8.GetString($dlBytes) -ne "FAKE_MP4_BINARY_PAYLOAD_1234567890_OK") {
        throw "Step 8a failed: downloaded bytes mismatch"
    }
    $got403 = $false
    try {
        Invoke-WebRequest -UseBasicParsing -Uri "$($doneCmd.files[0].download_url)tampered" -Method Get
    } catch {
        if ($_.Exception.Response.StatusCode.value__ -eq 403) { $got403 = $true }
    }
    if (-not $got403) { throw "Step 8b failed: expected 403 on invalid signature" }
    Write-Host "[PASS 8/9] Download bytes match 100% & tampered URL -> 403"

    # 9. Restart server -> commands & files persist with fresh download_url
    Stop-Process -Id $proc.Id -Force
    Start-Sleep -Milliseconds 500
    $proc = Start-Bridge
    $afterRestart = Invoke-RestMethod -Uri "$Base/commands" -Method Get -Headers $Headers
    $found = $afterRestart.commands | Where-Object { $_.id -eq $cmdId }
    if (-not $found -or $found.status -ne "done") { throw "Step 9a failed: command lost after restart" }
    $dlResp2 = Invoke-WebRequest -UseBasicParsing -Uri $found.files[0].download_url -Method Get
    if ([System.Text.Encoding]::UTF8.GetString($dlResp2.Content) -ne "FAKE_MP4_BINARY_PAYLOAD_1234567890_OK") {
        throw "Step 9b failed: file unreadable after restart"
    }
    Write-Host "[PASS 9/9] Restart persistence verified (DB + fresh download_url)"
    Write-Host "`nALL 9/9 ACCEPTANCE TESTS PASSED!"
}
finally {
    if ($proc -and -not $proc.HasExited) {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    }
    Remove-Item -Recurse -Force $TestDir -ErrorAction SilentlyContinue
}
