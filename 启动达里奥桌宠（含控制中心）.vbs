Set WshShell = CreateObject("WScript.Shell")
Set Fso = CreateObject("Scripting.FileSystemObject")
Dir = Fso.GetParentFolderName(WScript.ScriptFullName)
ElectronExe = Dir & "\node_modules\electron\dist\electron.exe"
WshShell.CurrentDirectory = Dir
WshShell.Run """" & ElectronExe & """ """ & Dir & """ --open-dashboard", 0, False
