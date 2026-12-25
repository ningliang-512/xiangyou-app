$ErrorActionPreference='Stop'
$dir='C:\Users\NingLiang\.pachat\deepseek-token-acdec7cf.listen-run\repo-review'
$file=Join-Path $dir 'app\src\main\java\com\ning\xiangyou\CryptoStore.kt'
$src=Get-Content -Raw -Encoding UTF8 $file
$lines=Get-Content -Encoding UTF8 $file
$base='60c5064f4bbd657d37753dcbdedc789fcf6ae8ca'; $head='4ead879bc5ece2d7e26f913b4885b558df0c45dc'
$changed=(git -C $dir diff --name-only $base $head) -join ','
$ok=$true
function Check($name,$cond,$detail){ if($cond){Write-Output "PASS | $name | $detail"} else {Write-Output "FAIL | $name | $detail"; $script:ok=$false} }
Check '1.scope' ($changed -eq 'app/src/main/java/com/ning/xiangyou/CryptoStore.kt') "changed files=[$changed]"
$m=[regex]::Match($src,'override fun commitLogin[\s\S]*?(?=\n\s*override fun commitClear)')
$c=[regex]::Match($src,'override fun commitClear[\s\S]*?(?=\n\s*override fun writeAuthIfNoPending)')
foreach($pair in @(@('commitLogin',$m.Value),@('commitClear',$c.Value))){ $n=$pair[0]; $t=$pair[1]
  $iCommit=$t.IndexOf('ed.commit()')
  $iAllow=$t.IndexOf('txCommitAllowed')
  $iEpoch=$t.IndexOf('if (writesJwEpoch) {')
  $iClear=$t.IndexOf('if (writesJwEpoch) epochMigrationFailed = false')
  Check "$n.pendingGateFirst" ($iAllow -ge 0 -and $iAllow -lt $iEpoch -and $iAllow -lt $iCommit) "index txCommitAllowed=$iAllow epochWrite=$iEpoch commit=$iCommit"
  Check "$n.singleCommit" (([regex]::Matches($t,'ed\.commit\(\)')).Count -eq 1) "ed.commit() count=$(([regex]::Matches($t,'ed\.commit\(\)')).Count)"
  Check "$n.epochWriteGuarded" ($iEpoch -ge 0 -and $iEpoch -lt $iCommit) "epoch write before commit"
  Check "$n.epochKeyEncryptedUUID" ($t.Contains('ed.putString(KEY_JW_AUTH_EPOCH, encrypt(UUID.randomUUID().toString()))')) "line: $($lines | Where-Object {$_ -match 'KEY_JW_AUTH_EPOCH, encrypt'} | Select-Object -First 1)" 
  Check "$n.clearOnlyAfterTrue" ($t -match 'if \(ed\.commit\(\)\) \{\s*if \(writesJwEpoch\) epochMigrationFailed = false\s*TxCommitResult\.COMMITTED\s*\} else TxCommitResult\.FAILED') "clear inside commit true branch"
}
$countEpochDecl=([regex]::Matches($src,'const val KEY_JW_AUTH_EPOCH')).Count
$countEpochWrites=([regex]::Matches($src,'ed\.putString\(KEY_JW_AUTH_EPOCH')).Count
$countEpochReads=([regex]::Matches($src,'(get|getResult|contains)\s*\(\s*KEY_JW_AUTH_EPOCH')).Count
Check '6.epochKeyOccurrences' ($countEpochDecl -eq 1 -and $countEpochWrites -eq 2 -and $countEpochReads -eq 0) "decl=$countEpochDecl writes=$countEpochWrites reads=$countEpochReads"
$flagAssigns=[regex]::Matches($src,'epochMigrationFailed\s*=\s*([^\s;]+)') | ForEach-Object {$_.Groups[1].Value}
Check '7.flagOnlyFalseAssignments' (($flagAssigns -join ',') -eq 'false,false') "assign values=$($flagAssigns -join ',')"
Check '8.noFlagTrue' (-not ($src -match 'epochMigrationFailed\s*=\s*true')) "no set true"
Check '9.jwOnlyFlag' ($src -match 'jwPersistence\s*=\s*PrefsTxPersistence\(\s*KEY_JW_TX_PENDING,\s*KEY_JW_LOGOUT_PENDING,\s*writesJwEpoch\s*=\s*true\s*\)' -and $src -match 'sdPersistence\s*=\s*PrefsTxPersistence\(KEY_SD_TX_PENDING\)') "jw true only; sd default false"
Check '10.defaultFalse' ($src -match 'private val writesJwEpoch: Boolean = false') "constructor default false"
Check '11.noA5TestChange' (-not ($changed -match 'A5SessionGuardTest|a5-race-test')) "changed only CryptoStore.kt"
$hunks=git -C $dir diff -U0 $base $head | Select-String '^@@' | ForEach-Object {$_.Line}
$maxHunk=0; foreach($h in $hunks){ if($h -match '\+(\d+)'){ $n=[int]$Matches[1]; if($n -gt $maxHunk){$maxHunk=$n} } }
Check '12.noAuthSessionHunk' ($maxHunk -lt 390) "max added hunk start=$maxHunk; AuthSession starts near line 395"
if($ok){Write-Output 'OVERALL: PASS (source-level contract checks only; NOT runtime behavior tests)'} else {Write-Output 'OVERALL: FAIL'; exit 1}

