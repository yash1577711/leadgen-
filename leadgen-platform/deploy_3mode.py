#!/usr/bin/env python3
"""Deploy 3-mode WhatsApp system to VPS."""
import paramiko, os, sys

HOST = '103.118.183.166'
PORT = 22
USER = 'root'
PASS = '1KkmQAoKO5FM1Jh'
REMOTE = '/opt/leadgen-platform'
LOCAL  = r'C:\Users\yk157\leadgen-platform\leadgen-platform'

FILES = [
    'server/src/models/AppSettings.model.js',
    'server/src/services/outreach/WhatsAppDispatcher.js',
    'server/src/services/outreach/WatiService.js',
    'server/src/services/outreach/AiSensyService.js',
    'server/src/services/outreach/WhatsAppMultiService.js',
    'server/src/routes/whatsapp.routes.js',
    'client/src/pages/WhatsAppPage.jsx',
]

ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect(HOST, PORT, USER, PASS, timeout=30)
sftp = ssh.open_sftp()

for rel in FILES:
    local_path  = os.path.join(LOCAL, rel.replace('/', os.sep))
    remote_path = f'{REMOTE}/{rel}'
    # Ensure remote dir exists
    remote_dir = remote_path.rsplit('/', 1)[0]
    try:
        sftp.stat(remote_dir)
    except FileNotFoundError:
        stdin, stdout, stderr = ssh.exec_command(f'mkdir -p {remote_dir}')
        stdout.channel.recv_exit_status()
    sftp.put(local_path, remote_path)
    print(f'  OK {rel}')

sftp.close()

print('\nBuilding server + client...')
cmd = ('cd /opt/leadgen-platform && '
       'docker compose build server client 2>&1 && '
       'docker compose up -d server client 2>&1')
stdin, stdout, stderr = ssh.exec_command(cmd, timeout=300)
raw = stdout.read().decode('utf-8', errors='replace')
print(raw)
exit_code = stdout.channel.recv_exit_status()
print(f'\nExit code: {exit_code}')

print('\nContainer status:')
_, out, _ = ssh.exec_command('cd /opt/leadgen-platform && docker compose ps 2>&1')
print(out.read().decode('utf-8', errors='replace'))

ssh.close()
print('Done.')
