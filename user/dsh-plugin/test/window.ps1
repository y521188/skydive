$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
$window = [Windows.Window]::new()
$window.Title = "Skydive test $PID"
$window.Width = 340
$window.Height = 180
$window.ShowActivated = $false
$panel = [Windows.Controls.StackPanel]::new()
$window.Content = $panel
$field = [Windows.Controls.TextBox]::new()
[Windows.Automation.AutomationProperties]::SetAutomationId($field, 'topic')
$button = [Windows.Controls.Button]::new()
$button.Content = 'Save'
[Windows.Automation.AutomationProperties]::SetAutomationId($button, 'save')
$status = [Windows.Controls.TextBlock]::new()
$status.Text = 'pending'
[Windows.Automation.AutomationProperties]::SetAutomationId($status, 'state')
foreach ($item in @($field,$button,$status)) { [void]$panel.Children.Add($item) }
$button.Add_Click({ $status.Text = 'saved ' + $field.Text })
$window.Add_ContentRendered({ [Console]::WriteLine('ready') })
$timer = [Windows.Threading.DispatcherTimer]::new()
$timer.Interval = [TimeSpan]::FromSeconds(30)
$timer.Add_Tick({ $window.Close() })
$timer.Start()
[void]$window.ShowDialog()
