# Run against a new, idle copy only. Never clear existing calculations.
param([Parameter(Mandatory=$true)][string]$Desktop, [string]$Plugin = (Join-Path $PSScriptRoot '..'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$element = [Windows.Automation.AutomationElement]
$scope = [Windows.Automation.TreeScope]
$path = Join-Path (Get-AppxPackage Microsoft.WindowsCalculator).InstallLocation 'CalculatorApp.exe'
if (!(Test-Path -LiteralPath $path) -or (Get-Process CalculatorApp -ErrorAction SilentlyContinue)) {
    throw 'Requires Windows Calculator installed and closed'
}
function Get-CalculatorRoot($app) {
    $condition = [Windows.Automation.PropertyCondition]::new($element::ProcessIdProperty, $app.Id)
    $frames = $element::RootElement.FindAll($scope::Children, [Windows.Automation.PropertyCondition]::new(
        $element::ClassNameProperty, 'ApplicationFrameWindow'))
    foreach ($frame in $frames) {
        $core = $frame.FindFirst($scope::Children, $condition)
        if ($core -and $core.Current.ClassName -eq 'Windows.UI.Core.CoreWindow' -and
            $frame.Current.Name -eq $core.Current.Name) {
            return @{ frame=$frame; core=$core }
        }
    }
}
$start = Get-Date
& "$env:SystemRoot\System32\calc.exe"
$binding = $null
try {
    do {
        Start-Sleep -Milliseconds 200
        $apps = @(Get-Process CalculatorApp -ErrorAction SilentlyContinue)
        if ($apps.Count -gt 1) { throw 'Ambiguous Calculator process' }
        if ($apps.Count -eq 1) {
            $app = $apps[0]
            if ($app.Path -ne $path -or $app.StartTime -lt $start) { throw 'Unexpected process' }
            $binding = Get-CalculatorRoot $app
        }
        if (((Get-Date) - $start).TotalSeconds -gt 10) { throw 'No matching Calculator frame' }
    } until ($binding)
    $condition = [Windows.Automation.PropertyCondition]::new($element::AutomationIdProperty, 'CalculatorResults')
    $display = $binding.core.FindFirst($scope::Descendants, $condition)
    if (!$display -or $display.Current.Name -notmatch '^(.*\s)0$') { throw 'Expected an idle display ending in zero' }
    $prefix = $Matches[1]
    & node (Join-Path $PSScriptRoot 'flow-host.cjs') $Desktop $Plugin --calculator $app.Id $binding.core.Current.Name $prefix $path
    if ($LASTEXITCODE -ne 0 -or $display.Current.Name -cne ($prefix + '42')) { throw 'Independent readback failed' }
    Write-Output 'PASS: Windows Calculator 4, 2 verified by UI Automation'
} finally {
    if ($binding -and !$app.HasExited -and $binding.core.Current.ProcessId -eq $app.Id) {
        $binding.frame.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern).Close()
    }
}
