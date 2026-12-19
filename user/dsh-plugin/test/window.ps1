param([string]$Title, [switch]$SecondField)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
$window = [Windows.Window]::new()
$window.Title = if ($Title) { $Title } else { "Skydive test $PID" }
$window.Width = 340
$window.Height = 180
$window.ShowActivated = $false
$panel = [Windows.Controls.StackPanel]::new()
$window.Content = $panel
$secret = [Windows.Controls.PasswordBox]::new()
[Windows.Automation.AutomationProperties]::SetAutomationId($secret, 'hiddenSecret')
[void]$panel.Children.Add($secret)
$field = [Windows.Controls.TextBox]::new()
[Windows.Automation.AutomationProperties]::SetAutomationId($field, 'topic')
$button = [Windows.Controls.Button]::new()
$button.Content = 'Save'
[Windows.Automation.AutomationProperties]::SetAutomationId($button, 'save')
$status = [Windows.Controls.TextBlock]::new()
$status.Text = 'pending'
[Windows.Automation.AutomationProperties]::SetAutomationId($status, 'state')
foreach ($item in @($field,$button,$status)) { [void]$panel.Children.Add($item) }
if ($SecondField) {
    $extra = [Windows.Controls.TextBox]::new()
    [Windows.Automation.AutomationProperties]::SetAutomationId($extra, 'extra')
    [void]$panel.Children.Add($extra)
}
$button.Add_Click({ $status.Text = 'saved ' + $field.Text })
$dialog = [Windows.Window]::new()
$dialog.Title = "Owned $PID"
$dialog.Width = 120
$dialog.Height = 80
$dialog.ShowActivated = $false
$child = [Windows.Controls.TextBox]::new()
$child.Text = 'owned'
[Windows.Automation.AutomationProperties]::SetAutomationId($child, 'nested')
$dialog.Content = $child
$window.Add_ContentRendered({
    $dialog.Owner = $window
    $dialog.Show()
    [Console]::WriteLine('ready')
})
$timer = [Windows.Threading.DispatcherTimer]::new()
$timer.Interval = [TimeSpan]::FromSeconds(30)
$timer.Add_Tick({ $window.Close() })
$timer.Start()
[void]$window.ShowDialog()
