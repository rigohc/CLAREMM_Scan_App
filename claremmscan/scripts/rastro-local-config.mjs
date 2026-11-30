import { mkdir,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const [directory,project,start]=process.argv.slice(2);
if(!directory || !/^rastro-(rc|phase71)[a-z0-9-]{0,24}$/.test(project||'') || !/^\d{5}$/.test(start||'') ||
  Number(start)<1024 || Number(start)>65528) throw Error('Indica un directorio, un proyecto rastro-rc de prueba y un puerto base.');
const port=Number(start);
const config={
  project_id:project,
  api:{enabled:true,port,schemas:['public','graphql_public'],extra_search_path:['public','extensions'],max_rows:1000},
  db:{port:port+1,shadow_port:port+2,major_version:17,seed:{enabled:false}},
  realtime:{enabled:false},studio:{enabled:false},analytics:{enabled:false},edge_runtime:{enabled:false},
  local_smtp:{enabled:false},storage:{enabled:true},auth:{enabled:true,site_url:'http://127.0.0.1:'+port},
};
await mkdir(join(directory,'supabase'),{recursive:true});
await writeFile(join(directory,'supabase/config.jsonc'),JSON.stringify(config,null,2)+'\n',{mode:0o600});
