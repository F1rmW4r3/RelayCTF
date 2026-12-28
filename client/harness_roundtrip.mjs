// Isolated Cordis runtime. No model, provider, sessions, filesystem or shell plugins.
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import os from 'node:os';
import {existsSync} from 'node:fs';
import {once} from 'node:events';
import {strict as assert} from 'node:assert';
import {createInterface} from 'node:readline';

const root = path.resolve(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'profiles');
const dirs = ['', 'desktop', 'web'].map(s => path.join(root, s, 'node_modules', '@deepseek-ai'));
const override = process.env.RELAY_DSH_PLUGIN;
if (override && path.isAbsolute(override)) dirs.unshift(path.resolve(path.dirname(override),'../..'));
const load = async name => {
    const entry = name === 'dsh-mcp-client' && override && path.isAbsolute(override) ? override :
        dirs.map(dir => path.join(dir, name, 'lib', 'index.js')).find(existsSync);
    if (!entry) throw Error('Missing DSH module');
    return import(pathToFileURL(entry).href);
};

const lines = createInterface({input: process.stdin});
let ctx;
try {
    const [data] = await once(lines, 'line');
    const {title, command, args} = JSON.parse(data);
    assert.match(title, /^接力自检-[0-9a-f]{16}$/);
    const {Context} = await load('cordis');
    ctx = new Context();
    for (const name of ['dsh-system-prompt', 'dsh-tools', 'dsh-mcp-client']) {
        const mod = await load(name);
        const config = name === 'dsh-mcp-client' ? {
            transport:'stdio',serverName:'relay_notes',command,args,
            toolCallTimeoutMs:4000, startupTimeoutMs:6000, failOnStartupError:true,
            reconnect:{enabled:false}
        } : {};
        await ctx.plugin(mod.default || mod, config).await();
    }
    const call = async (name, fields = {}) => {
        const def = ctx.tools.get('mcp__relay_notes__relay_' + name);
        const result = await def.execute(fields, {signal:AbortSignal.timeout(5000)});
        return JSON.parse(result.content[0].text);
    };
    const progress = await call('progress');
    assert.equal(progress.题名, title);
    assert.equal(progress.负责人,'小林、阿乔');
    const notes = await call('notes',{author:'小林',keyword:'图书',page:1});
    assert.equal(notes.共享笔记[0].记录, '图书已入库');
    assert.equal((await call('statement')).题面,'核对图书目录');
    assert.ok((await call('activity',{author:'阿乔',limit:1})).活动记录.length);
    const question = await call('question');
    assert.equal(question.资料.协作摘要.题名, title);
    assert.equal(question.资料.整理要求, '请核对交接');
    await call('reply', {request_id:question.request_id, text:'已收到入库记录'});
    await call('draft',{text:'下一步核对书架编号'});
    const picked = once(lines, 'line');
    process.stdout.write('REPLIES_READY\n');
    assert.equal((await picked)[0], 'PICKED');
    const selected = await call('context');
    assert.deepEqual(selected.共享笔记.map(n=>[n.编号,n.记录]),[[2,'归还日期待核实']]);
    assert.ok(!selected.负责人 && !selected.题面);
    assert.equal((await call('notes',{keyword:'入库'})).命中,0);
    await assert.rejects(call('statement'), /授权/);
    const live = once(lines, 'line');
    process.stdout.write('PICKED_OK\n');
    assert.equal((await live)[0], 'LIVE');
    const updated = await call('context');
    assert.equal(updated.共享笔记.length,3);
    assert.equal(updated.共享笔记.at(-1).记录,'新书架已登记');
    await assert.rejects(call('activity'), /授权/);
    const revoked = once(lines, 'line');
    process.stdout.write('LIVE_OK\n');
    assert.equal((await revoked)[0], 'REVOKED');
    await assert.rejects(call('context'), /授权/);
    await assert.rejects(call('progress'), /授权/);
    process.stdout.write('CHECK_OK\n');
} catch {
    process.exitCode = 1;
} finally {
    lines.close();
    if (ctx) await ctx.fiber.dispose();
}
