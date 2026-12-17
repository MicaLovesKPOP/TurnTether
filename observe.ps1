# SPDX-License-Identifier: AGPL-3.0-or-later
param([int]$Target)
$ErrorActionPreference='Stop'
if ((Split-Path $PWD -Leaf) -notlike 'turntether-*' -or
    $env:CODEX_ELECTRON_USER_DATA_PATH -ne (Join-Path $PWD 'profile') -or
    $env:CODEX_HOME -ne (Join-Path $PWD 'home') -or
    $env:CODEX_APP_SERVER_WS_URL -notmatch '^ws://127\.0\.0\.1:\d+/[a-f0-9]{64}$') {
  throw 'Requires disposable fixture'
}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$a=[Windows.Automation.AutomationElement]
$filter=New-Object Windows.Automation.PropertyCondition($a::ProcessIdProperty,$Target)
$seen=@{}
$skips=0
$ready=[datetime]::UtcNow.AddSeconds(5)
$until=[datetime]::UtcNow.AddSeconds(78)
if ($env:TURNTETHER_PHYSICAL_LAB -eq '1') { $until=[datetime]::UtcNow.AddSeconds(230) }
$invoke=[Windows.Automation.InvokePattern]::Pattern
while ([datetime]::UtcNow -lt $until -and !(Test-Path 'stop-desktop')) {
  Start-Sleep -Milliseconds 350
  try {
    foreach($root in $a::RootElement.FindAll([Windows.Automation.TreeScope]::Children,$filter)){
      if (!$root -or $root.Current.ProcessId -ne $Target) {continue}
      $seen['window']=$true;$seen['scans']=[int]$seen.scans+1
      $edit=$null
      $send=$null
      $items=$root.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
      foreach($item in $items){
        $c=$item.Current
        if ($c.IsOffscreen) {continue}
        if ($c.ControlType -eq [Windows.Automation.ControlType]::Text -and $c.Name.Trim() -cmatch '^(TTConnected|TTConfirmed)$') {$seen[$c.Name.Trim()]=$true}
        if ($c.Name -eq 'Recents' -and [datetime]::UtcNow -gt $ready -and !$seen.recentOpened -and $c.ControlType -eq [Windows.Automation.ControlType]::Button) {
          $recentPattern=$null
          if ($item.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$recentPattern) -and $recentPattern.Current.ExpandCollapseState -eq 'Collapsed') {$recentPattern.Expand();$seen['recentOpened']=$true}
        }
        if ($c.ControlType -eq [Windows.Automation.ControlType]::Button) {
          if ($c.Name -ceq "Skip" -and $c.IsEnabled -and $skips -lt 2 -and !$seen.invoked) {
            $skips++
            $item.GetCurrentPattern($invoke).Invoke()
            break
          }
          if ($c.Name -match 'LAB_FIRST|TurnTether connection check|TTConnected' -and !$seen.invoked -and [datetime]::UtcNow -gt $ready) {
            $item.GetCurrentPattern($invoke).Invoke()
            $seen['invoked']=$true
          }
          if ($c.Name -ceq 'Send' -and $c.IsEnabled -and $c.ClassName.Contains('size-token-button-composer')) {$send=$item}
        }
        if ($c.ClassName -like 'ProseMirror*' -and $c.ControlType -eq [Windows.Automation.ControlType]::Edit) {
          $seen['composer']=$true
          $edit=$item
        }
        foreach ($match in [regex]::Matches($c.Name,'LAB_FIRST|LAB_STEER|LAB_NEXT|DesktopCorrection|DesktopFollowup|LAB_REPLY_[0-6]|LAB_MAIN_AGAIN|TurnTetherReply|Finish Windows setup|Try again|Skip')){
          $seen[$match.Value]=$true
        }
      }
      if (($seen.LAB_REPLY_3 -or $seen.TTConnected) -and $edit -and (Test-Path 'request-send') -and !$seen.sendInvoked) {
        $p=$edit.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
        if (!$seen.filled -and !$p.Current.IsReadOnly -and !$p.Current.Value.Trim()) {
          $p.SetValue('TurnTetherReply')
          $seen['filled']=$true
        } elseif ($seen.filled -and $p.Current.Value.Trim() -ceq 'TurnTetherReply' -and $send) {
          $seen['sendInvoked']=$true
          $send.GetCurrentPattern($invoke).Invoke()
        }
      }
    }
    [IO.File]::WriteAllText((Join-Path $PWD 'observed.json'),($seen|ConvertTo-Json -Compress))
  } catch {$seen["scanRetry"]=$true;continue}
}
