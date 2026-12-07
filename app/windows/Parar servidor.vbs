' Parar servidor.vbs: encerra o servidor escondido da Fita LED (porta 8787).
' Nao e obrigatorio usar: o servidor quase nao gasta memoria.
Option Explicit
Dim sh
Set sh = CreateObject("WScript.Shell")
sh.Run "powershell -NoProfile -WindowStyle Hidden -Command ""Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }""", 0, True
