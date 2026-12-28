"""Join a trusted private team with the user's normal CA store or one supplied PEM."""
from pathlib import Path
import hashlib
import ssl
import sys
from relay import main
from endpoint import endpoint

if __name__=='__main__':
    addr=input('Team server URL (https://PUBLIC-IP): ').strip()
    if not addr:raise SystemExit('Missing team server URL')
    try:
        _,_,public_https=endpoint(addr)
        if public_https:
            print('请确认这是队长提供的地址。正在验证 HTTPS 证书…',flush=True)
        if not public_https and '--ca' not in sys.argv:
            ca=input('Trusted certificate (.pem) path, or Enter for system trust: ').strip().strip('"')
            if ca:
                der=ssl.PEM_cert_to_DER_cert(Path(ca).read_text(encoding='ascii'))
                print('Certificate SHA-256:',hashlib.sha256(der).hexdigest())
                if input('Matches the team host fingerprint? [y/N] ').strip().lower()!='y':
                    raise SystemExit('Certificate not confirmed.')
                sys.argv.extend(['--ca',ca])
        sys.argv=[sys.argv[0],'--join',addr,*sys.argv[1:]]
        main()
    except (ValueError,OSError) as e:raise SystemExit(str(e)) from None
