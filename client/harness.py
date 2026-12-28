"""Local, reversible Desktop setup for the RelayCTF handoff tools."""
import argparse
import json
import os
from pathlib import Path
import re
import sys
import tempfile

from relay_version import LOCAL_PORT

ROOT = Path(__file__).resolve().parent
BEGIN = '# RelayCTF managed MCP begin'
END = '# RelayCTF managed MCP end'
EMPTY = '# RelayCTF original empty list: '


def command_info(port):
    if type(port) is not int or not 1 <= port <= 65535:
        raise ValueError('本机端口无效')
    return dict(command=str(Path(sys.executable).resolve()),
                args=['-B', str(ROOT / 'relay_mcp.py'), '--client', 'deepseek', '--port', str(port)])


def overlay(port):
    config = command_info(port)
    return ('- insert:\n'
            '    - id: relay-notes\n'
            "      name: '@deepseek-ai/dsh-mcp-client'\n"
            '      config:\n'
            '        serverName: relay_notes\n'
            '        transport: stdio\n'
            '        command: ' + json.dumps(config['command'], ensure_ascii=False) + '\n'
            '        args: ' + json.dumps(config['args'], ensure_ascii=False))


def profile():
    base = Path(os.environ.get('DSH_HOME') or Path.home() / '.dsh').expanduser()
    if not base.is_absolute():
        raise ValueError('DSH_HOME 必须是绝对路径')
    return base / 'profiles' / 'desktop' / 'cordis.patch.yml'


def desktop_status(port):
    """Return a status code, never the user's patch or other settings."""
    try:
        target=profile()
        if not target.parent.is_dir():return 'no_profile'
        if target.is_symlink():return 'unknown'
        if not target.exists():return 'missing'
        if not target.is_file():return 'unknown'
        with target.open('rb') as stream:
            raw=stream.read(1048577)
        if len(raw)>1048576:return 'unknown'
        text=raw.decode('utf-8-sig').replace('\r\n','\n')
        if BEGIN in text or END in text:
            return ('matched' if text.count(BEGIN)==text.count(END)==1 and
                    BEGIN+'\n'+overlay(port)+'\n'+END in text else 'different')
        if re.search(r'(?m)^\s*(?:-\s*)?(?:id|serverName)\s*:\s*[\x22\x27]?relay[-_]notes\b',text):
            return 'manual'
        return 'missing'
    except (OSError,ValueError):
        return 'unknown'


def change(original, port, remove):
    """Preserve unrelated profile bytes, including BOM and line endings."""
    text = original.decode('utf-8')
    newline = '\r\n' if '\r\n' in text else '\n'
    block = (BEGIN + '\n' + overlay(port) + '\n' + END + '\n').replace('\n', newline)
    if BEGIN in text or END in text:
        if text.count(BEGIN)!=1 or text.count(END)!=1 or block not in text:
            raise ValueError('已存在其他目录、端口或已修改的 RelayCTF 配置。请先在原目录解除接入，或手动核对。')
        if not remove:
            return original
        # Remove only the exact generated stanza. Restore a missing final newline too.
        clean=text.replace(newline + block, '', 1) if newline + block in text else text.replace(block, '', 1)
        if EMPTY + '[]' in clean:
            if any(line.strip() and not line.lstrip().startswith('#') for line in clean.lstrip('\ufeff').splitlines()):
                clean=clean.replace(EMPTY+'[]', '', 1)
            else:
                clean=clean.replace(EMPTY+'[]', '[]', 1)
        return clean.encode()
    if remove:
        return original
    if re.search(r'(?m)^\s*(?:-\s*)?(?:id|serverName)\s*:\s*[\x22\x27]?relay[-_]notes\b', text):
        raise ValueError('已配置同名服务，请在 Harness 中检查原配置，未修改文件。')
    significant = [line for line in text.lstrip('\ufeff').splitlines()
                   if line.strip() and not line.lstrip().startswith('#')]
    if EMPTY in text:
        raise ValueError('检测到不完整的 RelayCTF 标记，请手动核对。')
    if significant == ['[]']:
        text,count=re.subn(r'(?m)^(\ufeff?)\[\](?=\r?$)',lambda m:m[1]+EMPTY+'[]',text,count=1)
        if not count:raise ValueError('空列表格式需人工核对。')
    elif significant and (not significant[0].startswith('- ') or any(
            line[0] not in ' \t' and not line.startswith('- ') for line in significant)):
        raise ValueError('配置格式不适合自动追加，请从网页复制配置并手动合并。')
    return (text + newline + block).encode()


def install(target, port, remove=False):
    if not target.parent.is_dir():
        raise ValueError('未找到桌面配置目录，请先启动一次 DeepSeek Harness 桌面端。')
    if target.is_symlink():
        raise ValueError('配置文件为符号链接，请手动合并。')
    old = target.read_bytes() if target.exists() else b''
    new = change(old, port, remove)
    if old == new:
        return False
    fd, name = tempfile.mkstemp(dir=target.parent, prefix='.relay-', suffix='.tmp')
    tmp = Path(name)
    try:
        with os.fdopen(fd, 'wb') as out:
            out.write(new)
            out.flush()
            os.fsync(out.fileno())
        if (target.read_bytes() if target.exists() else b'') != old:
            raise ValueError('配置文件刚被其他程序更新，请退出 Harness 后重试。')
        os.replace(tmp, target)
    finally:
        tmp.unlink(missing_ok=True)
    return True


def main():
    parser = argparse.ArgumentParser(description='DeepSeek Harness 桌面端 MCP 配置')
    parser.add_argument('--port', type=int, default=LOCAL_PORT)
    parser.add_argument('--remove', action='store_true')
    parser.add_argument('--print', action='store_true', dest='show')
    opts = parser.parse_args()
    if opts.show:
        print(overlay(opts.port))
        return
    target = profile()
    print('目标', target)
    print('操作', '移除本项目的 MCP 配置' if opts.remove else '为桌面端添加 relay_notes，仅在网页授权后提供协作资料')
    print('本机端口', opts.port, '  请先退出 DeepSeek Harness。')
    if input('按 Enter 继续，输入其他内容取消  '):
        return
    if install(target, opts.port, opts.remove):
        print('配置已更新。请重新打开 DeepSeek Harness。')
    else:
        print('当前配置已经符合要求。')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, EOFError) as exc:
        raise SystemExit(f'未完成配置。{exc}') from None
