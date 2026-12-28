/* Probe the installed plugin in a temporary registry, never execute its tools. */
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
const base=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(process.env.DSH_HOME||path.join(os.homedir(),'.dsh'),'profiles');
const candidates=['','desktop','web'].map(scope=>path.join(root,scope,'node_modules','@deepseek-ai','dsh-mcp-client','lib','index.js'));
const override=process.env.RELAY_DSH_PLUGIN;
if(override && path.isAbsolute(override))candidates.unshift(override);
const plugin=candidates.find(existsSync);
if(!plugin)process.exit(2);
const mod=await import(pathToFileURL(plugin).href);
const python=process.argv[2];
if(!python||!path.isAbsolute(python))throw Error('Pass the absolute path of Python');
const config={
    transport:'stdio',serverName:'relay_notes',command:python,
    args:['-B',path.join(base,'relay_mcp.py'),'--client','deepseek'],
    env:{},cwd:base,toolCallTimeoutMs:6000,closeTimeoutMs:3000,
    allowCredentialTemplates:false,failOnStartupError:true
};
const names=['relay_context','relay_progress','relay_notes','relay_activity','relay_statement','relay_question','relay_reply','relay_draft'];
let ok=false;
if(typeof mod.probeServer==='function'){
    const res=await mod.probeServer({},config,{timeoutMs:8500});
    ok=names.every(n=>JSON.stringify(res).includes('"'+n+'"'));
}else if(typeof mod.apply==='function'){
    // Older releases publish their definitions via the Cordis extension point.
    const cleanup=[],tools=new Set();
    const ctx={
        root:{},logger:{info(){},error(){}},
        effect(start){cleanup.unshift(start())},
        tools:{register(def){tools.add(def.name);return ()=>tools.delete(def.name)}}
    };
    try{
        await mod.apply(ctx,config);
        ok=names.every(n=>tools.has('mcp__relay_notes__'+n));
    }finally{
        for(const dispose of cleanup)await dispose?.();
    }
}
console.log(JSON.stringify({ok,tools:ok?names:[]}));
if(!ok)process.exitCode=1;
