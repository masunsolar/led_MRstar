' Abrir Fita LED.vbs: abre o app sem janela de comando.
'
' Por que um .vbs: o Windows roda .vbs com o wscript, que nao mostra janela
' preta. Um .bat mostraria o console piscando.
'
' O que faz:
'  1. Se ainda nao ha servidor na porta 8787, inicia "python -m http.server"
'     escondido (janela oculta pelo parametro 0 do sh.Run), servindo a pasta
'     do app. Nao usamos pythonw: o http.server quebra sem console (stderr
'     vazio). Web Bluetooth exige localhost/127.0.0.1 ou https.
'  2. Abre o Edge em "modo app" (--app): janela propria, sem abas nem barra.
Option Explicit
Dim sh, fso, appDir, port, url, http, running
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
appDir = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
port = "8787"
url = "http://127.0.0.1:" & port & "/"  ' 127.0.0.1 e nao localhost: o Spotify exige

running = False
On Error Resume Next
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
http.setTimeouts 500, 500, 500, 500
http.Open "GET", url, False
http.Send
If Err.Number = 0 Then
  If http.Status = 200 Then running = True
End If
Err.Clear
On Error GoTo 0

If Not running Then
  ' 0 = janela escondida, False = nao espera o processo terminar
  sh.Run "python -m http.server " & port & " --bind 127.0.0.1 --directory """ & appDir & """", 0, False
  WScript.Sleep 1200
End If

sh.Run "msedge --app=" & url, 1, False
