# criar-atalho.ps1: cria o atalho "Fita LED" na Area de Trabalho e no Menu Iniciar.
# Rodar uma vez: clique com o botao direito > "Executar com o PowerShell".
$here   = Split-Path -Parent $MyInvocation.MyCommand.Path
$target = Join-Path $here 'Abrir Fita LED.vbs'
$icon   = Join-Path (Split-Path -Parent $here) 'icons\icon.ico'
$sh = New-Object -ComObject WScript.Shell
foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
  $lnk = $sh.CreateShortcut((Join-Path $dir 'Fita LED.lnk'))
  $lnk.TargetPath = "$env:WINDIR\System32\wscript.exe"
  $lnk.Arguments = "`"$target`""
  $lnk.WorkingDirectory = $here
  $lnk.IconLocation = $icon
  $lnk.Description = 'Controle da fita LED'
  $lnk.Save()
}
Write-Host 'Atalho criado na Area de Trabalho e no Menu Iniciar.'
