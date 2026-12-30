"""Aplica as nossas partes nativas no projeto android/ que o Capacitor gera.

A pasta android/ não vai para o repositório: ela é recriada a cada build por
"npx cap add android". Este script põe por cima o que é nosso: as classes Java,
as permissões, a versão e a assinatura. Rodar na raiz: python3 android-extra/aplicar.py
"""
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAIN = ROOT / 'android/app/src/main'


def swap(text, old, new):
    """Troca exatamente uma vez; se o modelo do Capacitor mudar, falha aqui e não no celular."""
    assert text.count(old) == 1, f'esperava 1 "{old}", achei {text.count(old)}'
    return text.replace(old, new)


for f in (ROOT / 'android-extra/java').glob('*.java'):
    shutil.copy(f, MAIN / 'java/com/fitaled/app' / f.name)

manifest = MAIN / 'AndroidManifest.xml'
xml = manifest.read_text()
if 'SleepService' not in xml:
    perms = ['RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS',  # cenas que ouvem o microfone
             'WAKE_LOCK', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_CONNECTED_DEVICE', 'POST_NOTIFICATIONS']  # Dormir
    lines = ''.join(f'    <uses-permission android:name="android.permission.{p}" />\n' for p in perms)
    xml = swap(xml, '</manifest>', lines + '</manifest>')
    xml = swap(xml, '</application>', '    <service android:name=".SleepService" android:exported="false"\n'
                    '            android:foregroundServiceType="connectedDevice" />\n    </application>')
    manifest.write_text(xml)

version = re.search(r"VERSION = '([\d.]+)'", (ROOT / 'app/js/version.js').read_text()).group(1)
gradle = ROOT / 'android/app/build.gradle'
g = gradle.read_text()
if 'FITA_KEYSTORE' not in g:
    g, n = re.subn(r'versionCode \d+', "versionCode Integer.parseInt(System.getenv('FITA_VERSION_CODE') ?: '1')", g)
    g, m = re.subn(r'versionName "[^"]*"', f'versionName "{version}"', g)
    assert n == m == 1, 'versionCode/versionName não encontrados'
    # A senha e a chave vêm do ambiente: nunca ficam no repositório, que é público.
    g += '''
android {
    signingConfigs {
        fita {
            storeFile file(System.getenv('FITA_KEYSTORE') ?: 'sem-chave')
            storePassword System.getenv('FITA_KEYSTORE_PASSWORD')
            keyAlias 'fita-led'
            keyPassword System.getenv('FITA_KEYSTORE_PASSWORD')
        }
    }
    buildTypes { release { signingConfig signingConfigs.fita } }
}
'''
    gradle.write_text(g)
print(f'android/ pronto, versão {version}')
