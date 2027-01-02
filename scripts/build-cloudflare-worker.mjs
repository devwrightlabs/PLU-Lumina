import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const versions=fs.readdirSync(root+'/node_modules/.pnpm').filter(x=>x.startsWith('esbuild@'));
const require=createRequire(root+'/node_modules/.pnpm/'+versions[0]+'/node_modules/esbuild/package.json');
const esbuild=require('esbuild');
await esbuild.build({
 absWorkingDir:root+'/cloudflare/worker',
 entryPoints:['src/index.js'],outfile:'dist/index.js',bundle:true,format:'esm',platform:'browser',
 alias:{'node:dns/promises':root+'/cloudflare/worker/shims/dns-promises.js','node:net':root+'/cloudflare/worker/shims/net.js'},
 plugins:[{name:'repo-sources',setup(b){
   b.onResolve({filter:/^\.\.\/\.\.\/src\/(artifacts|lib)\//},args=>({path:root+'/'+args.path.slice('../../src/'.length)}));
 }}],
 nodePaths:[root+'/artifacts/api-server/node_modules',root+'/lib/studio-core/node_modules',root+'/node_modules']
});
