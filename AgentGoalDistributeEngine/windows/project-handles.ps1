# Only launched by an explicit registration request in a visible editor.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Windows.Forms, System.Drawing
$refs = @('System.dll','System.Core.dll','System.Windows.Forms.dll','System.Drawing.dll',
  [Windows.Automation.AutomationElement].Assembly.Location,
  [Windows.Automation.ControlType].Assembly.Location,[Windows.Rect].Assembly.Location)
Add-Type -Path (Join-Path $PSScriptRoot 'ProjectHandles.cs') -ReferencedAssemblies $refs
[ProjectHandles]::Run()
