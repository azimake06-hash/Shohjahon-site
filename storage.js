'use strict';
const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},max:5});
async function save(bucket,key,value){
 await pool.query(`INSERT INTO bot_state(bucket,state_key,state_value) VALUES($1,$2,$3::jsonb)
 ON CONFLICT(bucket,state_key) DO UPDATE SET state_value=EXCLUDED.state_value,updated_at=now()`,
 [bucket,String(key),JSON.stringify(value)]);
}
async function remove(bucket,key){await pool.query('DELETE FROM bot_state WHERE bucket=$1 AND state_key=$2',[bucket,String(key)]);}
class PersistentMap extends Map{
 constructor(bucket){super();this.bucket=bucket;}
 set(k,v){super.set(String(k),v);save(this.bucket,k,v).catch(e=>console.error('DB save:',e.message));return this;}
get(k){return super.get(String(k));}
has(k){return super.has(String(k));}
 delete(k){const r=super.delete(String(k));remove(this.bucket,k).catch(e=>console.error('DB delete:',e.message));return r;}
}
class PersistentSet extends Set{
 constructor(bucket){super();this.bucket=bucket;}
 add(v){super.add(String(v));save(this.bucket,v,true).catch(e=>console.error('DB save:',e.message));return this;}
 has(v){return super.has(String(v));}
 delete(v){const r=super.delete(String(v));remove(this.bucket,v).catch(e=>console.error('DB delete:',e.message));return r;}
}
async function initStorage(items){
 await pool.query(`CREATE TABLE IF NOT EXISTS bot_state(bucket text NOT NULL,state_key text NOT NULL,state_value jsonb NOT NULL,updated_at timestamptz DEFAULT now(),PRIMARY KEY(bucket,state_key))`);
 for(const c of items){
  const r=await pool.query('SELECT state_key,state_value FROM bot_state WHERE bucket=$1',[c.bucket]);
  for(const row of r.rows){if(c instanceof PersistentSet)Set.prototype.add.call(c,row.state_key);else Map.prototype.set.call(c,row.state_key,row.state_value);}
 }
 console.log('Supabase storage ready');
}
module.exports={PersistentMap,PersistentSet,initStorage};
