"""Build redistributable archives only from the reviewed release file list."""
from pathlib import Path
import hashlib
import zipfile
import tempfile

root=Path(__file__).resolve().parent
dist=root.parent/'dist'
version='0.13.0'

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def shared():
    for name in ('relay_version.py','ownership.py','batches.py','transfers.py','management.py','ui/app.js',
                 'ui/management.css','ui/management.js','ui/references.js',
                 'ui/handoff.js','ui/materials.js','ui/materials.css','ui/workspace.js'):
        if (root/'client'/name).read_bytes()!=(root/'server/app'/name).read_bytes():
            raise SystemExit('共享文件不一致 '+name)
    def core(path):
        return (root/path).read_text(encoding='utf-8').split('FILE_LIMIT =',1)[1].split('class Handler(',1)[0].strip()
    if core('client/relay.py')!=core('server/app/relay.py'):
        raise SystemExit('共享后端不一致')
    for folder in (root/'client',root/'server/app'):
        if f"VERSION = '{version}'" not in (folder/'relay_version.py').read_text(encoding='utf-8'):
            raise SystemExit('版本不一致')
        if f'data-version="{version}"' not in (folder/'ui/index.html').read_text(encoding='utf-8'):
            raise SystemExit('页面版本不一致')
    if digest(root/'server/vendor/waitress-3.0.2-py3-none-any.whl')!='c56d67fd6e87c2ee598b76abdd4e96cfad1f24cacdea5078d382b1f9d7b5ed2e':
        raise SystemExit('Waitress 依赖校验失败')

def build(kind,folder,top):
    files=[]
    for name in (root/'release-files.txt').read_text(encoding='utf-8').splitlines():
        path=root/name
        if not path.is_relative_to(folder) and name!='LICENSE':continue
        if not path.is_file() or path.resolve()!=path or not path.is_relative_to(root):
            raise SystemExit('请检查分发文件 '+name)
        if name not in {'.gitignore','.gitattributes','docs/.nojekyll'} and any(k.startswith('.') or k=='__pycache__' for k in Path(name).parts):
            raise SystemExit('拒绝打包本地数据目录')
        if path.suffix in ['.pem','.key','.pfx','.db','.sqlite','.sqlite3','.pyc'] or (path.suffix=='.json' and path.name!='manifest.json'):
            raise SystemExit('拒绝打包运行数据 '+name)
        files.append((path,top+'/'+('LICENSE' if name=='LICENSE' else path.relative_to(folder).as_posix())))
    target=dist/f'RelayCTF-v{version}-{kind}.zip'
    with tempfile.TemporaryDirectory(dir=dist) as tmp:
        archive=Path(tmp)/target.name
        with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
            for path,name in files:
                info=zipfile.ZipInfo(name)
                info.compress_type=zipfile.ZIP_DEFLATED
                info.external_attr=(0o100755 if name.endswith(('.sh','/relay-ip')) else 0o100644)<<16
                z.writestr(info,path.read_bytes())
        with zipfile.ZipFile(archive) as z:
            if z.testzip() or len(z.namelist())!=len(files):raise SystemExit('归档校验失败')
            for path,name in files:
                if z.read(name)!=path.read_bytes():raise SystemExit('压缩后内容不一致 '+name)
        archive.replace(target)
    print(target.name,len(files),digest(target))

if __name__=='__main__':
    shared()
    dist.mkdir(exist_ok=True)
    build('Server',root/'server',f'RelayCTF-server-v{version}')
    build('Client',root/'client',f'RelayCTF-client-v{version}')
    build('Source',root,f'RelayCTF-v{version}')
