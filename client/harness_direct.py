"""Plain-text handoffs through the installed DeepSeek Harness headless runtime."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

from streams import Stopped, NO_WINDOW, MAX_REPLY, PROMPT

MODEL = 'deepseek-flash'
# A fresh DSH_HOME prevents personal desktop plugins, MCP, account stores and
# history from entering this one-shot task. The executable is never chosen by HTTP.
_DISABLED = set("""
session-persistence-jsonl session-query-sqlite session-projection-cache
session-checkpoint-policy session-log-deepseek plugin-package-inventory-deepseek
command-feedback command-goal command-compact plugin-manager session-title-llm
otel session-telemetry-otel agent-instructions skill skill-filesystem commands
goal goal-round-driver plan-mode subagent agent-team subagent-spawn-in-process
subagent-fork-in-process web web-search-deepseek web-deepseek-api web-fetch-http
mcp-resources workflow-ptc ptc-runtime
""".split())
_SAFE_ENV = set("""
APPDATA PROGRAMFILES PROGRAMFILES(X86) LOCALAPPDATA USERPROFILE PATH SYSTEMROOT
TEMP TMP TMPDIR COMSPEC PATHEXT WINDIR HOMEDRIVE HOMEPATH SYSTEMDRIVE PROGRAMDATA USERNAME
NUMBER_OF_PROCESSORS PROCESSOR_ARCHITECTURE ALLUSERSPROFILE HOME USER LANG LC_ALL
SYSTEMDRIVE SYSTEMROOT HTTP_PROXY HTTPS_PROXY NO_PROXY SSL_CERT_FILE SSL_CERT_DIR
""".split())


def locate():
    override = os.environ.get('RELAY_DSH_PATH')
    if override:
        paths = [Path(override)]
    else:
        paths = [Path(x) for name in ('dsh','dsh.cmd') if (x:=shutil.which(name))]
        if os.name == 'nt':
            dirs = [Path.home()/'AppData/Local/Programs', Path(os.getenv('ProgramFiles','C:/Program Files')),
                    Path('D:/APPS'), Path('C:/APPS')]
            paths.extend(d/'DeepSeek Harness'/'resources/runtime/cli/bin/dsh.cmd' for d in dirs)
    for path in paths:
        if not path.is_absolute() or not path.is_file():
            continue
        if os.name != 'nt':
            if os.access(path,os.X_OK):return [str(path.resolve())]
            continue
        if path.name.lower()=='dsh.exe':return [str(path)]
        if path.name.lower()=='deepseek harness.exe':
            path=path.parent/'resources/runtime/cli/bin/dsh.cmd'
        if path.name.lower()=='dsh.cmd' and len(path.parents)>=5:
            resources=path.parents[3]
            exe=resources.parent/'DeepSeek Harness.exe'
            entry=resources/'app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'
            if (path.is_file() and exe.is_file() and (resources/'app.asar').is_file()
                    and path.parent == resources/'runtime/cli/bin'):
                # Mirror the bundled desktop CLI entry without invoking cmd.exe.
                return [str(exe),'--expose-internals',str(entry)]
    return None


def environment(prefix, tmp):
    env={k:v for k,v in os.environ.items() if k.upper() in _SAFE_ENV}
    env['DSH_HOME']=str(Path(tmp)/'home')
    if len(prefix)>1:env['ELECTRON_RUN_AS_NODE']='1'
    return env


def overlay(defaults):
    ids=set(re.findall(r'(?m)^- id: ([\w-]+)\s*$',defaults))
    # Both generations need a native registry, with every concrete tool disabled.
    native=ids & {'tool-executor-native','tool-registry-native'}
    if not native or not {'headless-runner','llm-deepseek','agent-default-model',
                          'system-prompt','tool-fs','tools','session-persistence-jsonl'} <= ids:
        raise ValueError('本机 Harness 配置结构不兼容，请改用桌面 MCP。')
    disabled=(_DISABLED & ids) | {x for x in ids if x.startswith('tool-') and x not in native}
    lines=''.join('- id: '+x+'\n  disabled: true\n' for x in sorted(disabled))
    return (lines+'- id: agent-default-model\n  config:\n    provider: deepseek-official\n    model: '+MODEL+
            '\n- id: system-prompt\n  config:\n    personaPrefix: '+json.dumps(PROMPT,ensure_ascii=False)+
            '\n- id: llm-deepseek\n  config:\n    baseURL: https://api.deepseek.com/anthropic\n'
            '    maxTokens: 2300\n    thinking: disabled\n')


def prepare(prefix, tmp, env):
    if not prefix:raise ValueError('未找到 DeepSeek Harness，请配置 RELAY_DSH_PATH。')
    result=subprocess.run([*prefix,'headless','--dump-default-config'],stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,env=env,cwd=tmp,timeout=15,creationflags=NO_WINDOW)
    if result.returncode:raise ValueError('无法加载本机 Harness 的 headless 配置。')
    (Path(tmp)/'relay.yml').write_text(overlay(result.stdout.decode('utf8','replace')),encoding='utf8')


def diagnose(prefix):
    if not prefix:return '未找到本机 Harness 命令，可用桌面 MCP。'
    try:
        with tempfile.TemporaryDirectory(prefix='relay-check-') as tmp:
            prepare(prefix,tmp,environment(prefix,tmp))
        return '本机 Harness 直连配置检查通过。未验证密钥或模型。'
    except (OSError,ValueError,subprocess.TimeoutExpired):
        return '本机 Harness 直连检查未通过，请核对版本或使用桌面 MCP。'


def parse_answer(raw, code):
    final=None
    for line in raw.splitlines():
        try:event=json.loads(line)
        except (ValueError,RecursionError):continue
        if not isinstance(event,dict):continue
        typ=event.get('type')
        if typ=='error':
            hint=str(event.get('message','')).lower()[:1000]
            if any(s in hint for s in ['401','unauthorized','api key','api_key']):
                raise ValueError('Harness 未能验证 DeepSeek API Key，请核对密钥。')
            if '429' in hint:raise ValueError('Harness 请求受到限流，请稍后再试。')
            if '402' in hint:raise ValueError('DeepSeek 账户余额不足。')
            raise ValueError('Harness 调用失败，请检查网络、密钥和模型额度。')
        if typ=='final':final=event
    if (code!=0 or not final or not isinstance(final.get('reason'),dict)
            or final['reason'].get('kind')!='completed' or not isinstance(final.get('text'),str)
            or not final['text'].strip()):
        raise ValueError('Harness 没有正常返回正文，请检查本机客户端或切换到 MCP。')
    text=final['text'].strip()
    return text if len(text)<=MAX_REPLY else text[:MAX_REPLY-1]+'…'


def complete(prefix, packet, key, emit, stop, timeout=110):
    if stop.is_set():raise Stopped()
    try:
        with tempfile.TemporaryDirectory(prefix='relay-harness-') as tmp:
            env=environment(prefix,tmp)
            prepare(prefix,tmp,env)
            if stop.is_set():raise Stopped()
            env['DEEPSEEK_API_KEY']=key
            prompt=PROMPT+'\n下面是经用户确认的资料与问题。\n'+json.dumps(packet,ensure_ascii=False)
            args=[*prefix,'headless','--patch','relay.yml','--permission-mode','read-only',
                  '--approval-policy','never','--json','-']
            with subprocess.Popen(args,cwd=tmp,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL,creationflags=NO_WINDOW) as proc:
                deadline=time.monotonic()+timeout
                data=prompt.encode('utf8')
                try:
                    while True:
                        if stop.is_set():raise Stopped()
                        if time.monotonic()>deadline:raise ValueError('Harness 等待超时，本次请求未自动重发。')
                        try:
                            raw,_=proc.communicate(input=data,timeout=.25)
                            break
                        except subprocess.TimeoutExpired:data=None
                finally:
                    if proc.poll() is None:
                        proc.kill()
                        proc.communicate(timeout=3)
                if stop.is_set():raise Stopped()
                text=parse_answer(raw,proc.returncode)
                emit(text)
                return text
    except (OSError,subprocess.TimeoutExpired):
        raise ValueError('本机 Harness 启动或退出异常，请检查安装目录和文件权限。') from None
