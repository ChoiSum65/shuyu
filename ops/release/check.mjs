import {readFileSync,readdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const path='backend/api/src/main/resources/db/migration/'
const locked=JSON.parse(readFileSync('ops/release/migrations.json','utf8'))
const migrations=readdirSync(path).filter(name=>name.endsWith('.sql')).sort()
assert.deepEqual(migrations,Object.keys(locked),'Review new migrations and update manifest')
for(const file of migrations){
  const sql=readFileSync(path+file,'utf8').replaceAll('\r\n','\n')
  assert.equal(createHash('sha256').update(sql).digest('hex'),locked[file],'Unexpected migration change '+file)
}
for(const dir of ['frontend/web/app','frontend/web/public','frontend/web/server']){
  for(const name of readdirSync(dir,{recursive:true}).filter(n=>/\.(vue|[cm]?[jt]s|html)$/.test(n))){
    assert.doesNotMatch(readFileSync(dir+'/'+name,'utf8'),/M0_PASSWORD|DB_PASSWORD|SHUYU_TEST_SCHEMA|SHUYU_BACKUP_MARKER/,name)
  }
}
console.log('Release checks passed, migrations:',migrations.length)
