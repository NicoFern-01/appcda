param([string]$Jdk = 'C:\Program Files\Microsoft\jdk-25.0.5.103-hotspot')
# Corre el oraculo de reglas contra firestore.rules del proyecto (requiere JDK 21+ y `npm install` en esta carpeta).
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$fb = Join-Path $aqui '..\node_modules\.bin\firebase.cmd'
$env:JAVA_HOME = $Jdk
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
$env:RULES_FILE = (Resolve-Path (Join-Path $aqui '..\firestore.rules')).Path
$env:ETIQUETA = 'firestore.rules (proyecto)'
Set-Location $aqui
& $fb emulators:exec --only firestore --project demo-cda-rules "node rules.test.mjs"
exit $LASTEXITCODE
