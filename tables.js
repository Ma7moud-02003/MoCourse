const fs=require('fs');const {Client}=require('/tmp/be/node_modules/pg');
const [host,port,user,password,database]=fs.readFileSync('/tmp/pgargs.txt','utf8').split('\n');
const c=new Client({host,port:Number(port),user,password,database,ssl:{rejectUnauthorized:false}});
(async()=>{await c.connect();const r=await c.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE '%notif%'");console.log(r.rows);await c.end();})();
