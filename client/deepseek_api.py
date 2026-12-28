"""Single-turn, text-only DeepSeek calls from the local desk."""
import http.client
import json
import os
import socket
import threading
import time
from contextlib import closing

from streams import MAX_REPLY, PROMPT, Stopped

CLIENT = 'deepseek_api'
MODEL = 'deepseek-flash'
ERRORS = {
    400: 'DeepSeek 未接受请求，请检查输入内容。',
    401: 'DeepSeek 密钥无效或已撤销，请更换密钥。',
    402: 'DeepSeek 账户余额不足。',
    403: 'DeepSeek 拒绝访问，请检查账户权限。',
    429: 'DeepSeek 请求频率过高，请稍后再试。',
}


def configured():
    return bool(os.getenv('DEEPSEEK_API_KEY', '').strip())


def key_for_request(value):
    key = os.getenv('DEEPSEEK_API_KEY', '') if value is None else value
    if not isinstance(key, str) or not key.strip():
        raise ValueError('请在确认窗口输入本次使用的 DeepSeek API Key。')
    key = key.strip()
    if len(key) > 512 or not key.isascii() or not key.isprintable() or ' ' in key:
        raise ValueError('DeepSeek API Key 格式有误。')
    return key


def _read(response, emit, stop, stats):
    if response.status != 200:
        raise ValueError(ERRORS.get(response.status, f'DeepSeek 请求失败（HTTP {response.status}）。'))
    text = ''
    size = 0
    for raw in response:
        if stop.is_set():
            raise Stopped()
        size += len(raw)
        if size > 2_000_000:
            raise ValueError('DeepSeek 返回的数据过大。')
        if not raw.startswith(b'data:'):
            continue
        data = raw[5:].strip()
        if data == b'[DONE]':
            if not text.strip():
                raise ValueError('DeepSeek 没有返回正文。')
            return text
        try:
            event = json.loads(data)
            if 'error' in event:
                raise KeyError()
            total = (event.get('usage') or {}).get('total_tokens')
            if type(total) is int and total > 0:
                stats['tokens'] = total
            if not event.get('choices') and 'usage' in event:
                continue
            choice = event['choices'][0]
            delta = choice['delta'].get('content')
            if delta is not None and not isinstance(delta, str):
                raise TypeError()
        except (KeyError, IndexError, AttributeError, ValueError, TypeError, RecursionError):
            raise ValueError('无法读取 DeepSeek 的流式回复。') from None
        if delta:
            # Do not surface reasoning_content, tool calls or provider diagnostics.
            text += delta
            if len(text) > MAX_REPLY:
                text = text[:MAX_REPLY] + '…'
                emit(text)
                return text
            emit(text)
        if choice.get('finish_reason') == 'length' and text:
            text += '…'
            emit(text)
        elif choice.get('finish_reason') not in (None, 'stop', 'length'):
            raise ValueError('DeepSeek 提前结束了本次回复。')
    raise ValueError('DeepSeek 流式连接提前断开，回复可能不完整。')


def complete(packet, key, emit, stop, timeout=110, *, stats=None):
    if stop.is_set():
        raise Stopped()
    body = json.dumps({
        'model': MODEL, 'stream': True, 'max_tokens': 1600,
        'stream_options': {'include_usage': True},
        'thinking': {'type': 'disabled'},
        'messages': [
            {'role': 'system', 'content': PROMPT},
            {'role': 'user', 'content': json.dumps(packet, ensure_ascii=False)},
        ],
    }, ensure_ascii=False).encode()
    headers = {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key_for_request(key)}
    deadline = time.monotonic() + timeout
    done = threading.Event()
    # Keep the socket handle even when the server sends Connection: close.
    # Interrupt a blocking SSE read if the user presses Stop before the first token.
    with closing(http.client.HTTPSConnection('api.deepseek.com', timeout=min(timeout, 12))) as conn:
        try:
            conn.connect()
            sock = conn.sock
            sock.settimeout(timeout)

            def interrupt():
                while not done.wait(.1):
                    if stop.is_set() or time.monotonic() >= deadline:
                        try:
                            sock.shutdown(socket.SHUT_RDWR)
                        except OSError:
                            pass
                        return

            if stop.is_set():
                raise Stopped()
            threading.Thread(target=interrupt, daemon=True).start()
            conn.request('POST', '/chat/completions', body, headers)
            with closing(conn.getresponse()) as response:
                return _read(response, emit, stop, stats if stats is not None else {})
        except (OSError, http.client.HTTPException):
            raise ValueError('无法连接 DeepSeek，或网络连接已中断。') from None
        finally:
            done.set()
            if stop.is_set():
                raise Stopped()
            if time.monotonic() >= deadline:
                raise ValueError('等待 DeepSeek 回复超时。')
