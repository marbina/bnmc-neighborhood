#!/usr/bin/env python3
"""Manual droplet rollout. Never runs SQL or changes Nginx, SSH or firewall rules."""
from pathlib import Path
from datetime import datetime,timezone
import hashlib,json,os,subprocess,time
ROOT=Path(__file__).resolve().parent.parent
APP='bnmc-staging'
ENV=Path('/opt/bnmc/staging.env')
def run(*args,capture=False,stdin=None):
    return subprocess.run(args,check=True,text=True,input=stdin,stdout=subprocess.PIPE if capture else None).stdout

def healthy(name):
    code="fetch('http://127.0.0.1:3080/api/config').then(async r=>process.exit(r.ok&&(await r.json()).release_version==='0.4.0'?0:1)).catch(()=>process.exit(1))"
    for _ in range(25):
        if subprocess.run(['docker','exec',name,'node','-e',code],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0:return True
        time.sleep(1)
    return False

def main():
    if os.geteuid()!=0:raise SystemExit('Run as root on the droplet.')
    info=json.loads(run('docker','inspect',APP,capture=True))[0]
    if info['Mounts'] or info['HostConfig']['PortBindings']!={'3080/tcp':[{'HostIp':'127.0.0.1','HostPort':'3081'}]}:
        raise SystemExit('Unexpected container ports/mounts. No changes made.')
    snapshot=json.loads((ROOT/'UPSTREAM-SNAPSHOT.json').read_text())
    expected=snapshot['files']
    baselines=[expected,*snapshot.get('alternatives',[])]
    probe="const fs=require('fs'),c=require('crypto');const names="+json.dumps(list(expected))+";const result={};for(const n of names){try{result[n]=c.createHash('sha256').update(fs.readFileSync('/app/'+n)).digest('hex')}catch{result[n]=null}}console.log(JSON.stringify(result));"
    actual=json.loads(run('docker','exec',APP,'node','-e',probe,capture=True))
    changed=[name for name,digest in expected.items() if actual.get(name)!=digest]
    if not any(all(actual.get(name)==digest for name,digest in baseline.items()) for baseline in baselines):raise SystemExit('The running app changed since this update was prepared. Reconcile before deployment: '+', '.join(changed))
    run('docker','exec','-i',APP,'node','--input-type=module',stdin=(ROOT/'scripts/preflight-community.mjs').read_text())
    stamp=datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')
    image='bnmc-nearby:hospitals-'+stamp;candidate=APP+'-community-check-'+stamp;backup=APP+'-before-community-'+stamp
    run('docker','build','--platform','linux/amd64','-t',image,str(ROOT))
    moved=False;stopped=False
    try:
        run('docker','run','-d','--name',candidate,'--env-file',str(ENV),'-e','NOTIFIER_KEY=',image)
        if not healthy(candidate):raise RuntimeError('Candidate did not start. The existing app is preserved.')
        if json.loads(run('docker','inspect',APP,capture=True))[0]['Id']!=info['Id']:raise RuntimeError('Another deployment changed the app. Stop and reconcile.')
        run('docker','stop',APP);stopped=True
        run('docker','rename',APP,backup);moved=True
        run('docker','run','-d','--name',APP,'--restart','unless-stopped','--env-file',str(ENV),'-p','127.0.0.1:3081:3080',image)
        if not healthy(APP):raise RuntimeError('The replacement did not become healthy.')
        print('Hospital directory 0.4.0 update is running at https://159-203-143-149.sslip.io/')
        print('Review it inside https://bnmc.org/around-bnmc/ with contributor and approver accounts.')
        print('Prior container retained: '+backup)
        print('Rollback commands (if no subsequent deployment has occurred):')
        print('docker stop '+APP)
        print('docker rename '+APP+' '+APP+'-community-undone-'+stamp)
        print('docker rename '+backup+' '+APP)
        print('docker start '+APP)
        print('The database migration is additive and can remain during an app rollback.')
    except BaseException:
        if moved:
            subprocess.run(['docker','rm','-f',APP],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            run('docker','rename',backup,APP);run('docker','start',APP)
        elif stopped:run('docker','start',APP)
        raise
    finally:
        subprocess.run(['docker','rm','-f',candidate],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
if __name__=='__main__':main()
